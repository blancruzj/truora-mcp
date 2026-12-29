'use strict';
// skills — serves the folders of ../skills over MCP (the io.modelcontextprotocol/skills
// extension, https://modelcontextprotocol.io/extensions/skills/overview): a client lists them,
// loads one when the task calls for it, and checks each file against its digest and size.
//
// A skill is a folder with a SKILL.md, whose front matter holds its name (the folder's own) and
// a description, one line each, and any other files it refers to by a relative path. The same
// skills are served to every client and in every environment; nothing in them is run here.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const EXTENSION = 'io.modelcontextprotocol/skills';
const MIME_TYPES = { '.md': 'text/markdown', '.json': 'application/json' };

// The front matter of a SKILL.md as an object. Only `name: value` lines are taken, so what is
// announced is, field by field, what the file says.
function frontmatterOf(text, file) {
  const block = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!block) throw new Error(`${file} has no front matter`);
  return Object.fromEntries(block[1].split('\n').map((line) => {
    const field = /^([a-z-]+): (\S.*)$/.exec(line);
    if (!field) throw new Error(`${file}: '${line}' is not a 'name: value' line`);
    return [field[1], field[2]];
  }));
}

const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : [path.join(dir, entry.name)])).sort();

// Every skill under a folder, and every file of theirs by its address (skill://<name>/<file>).
function loadSkills(root) {
  const skills = [];
  const files = new Map();
  for (const name of fs.readdirSync(root).sort()) {
    const dir = path.join(root, name);
    if (!fs.existsSync(path.join(dir, 'SKILL.md'))) continue;
    const resources = filesUnder(dir).map((file) => {
      const data = fs.readFileSync(file);
      const uri = `skill://${name}/${path.relative(dir, file).split(path.sep).join('/')}`;
      files.set(uri, { uri, mimeType: MIME_TYPES[path.extname(file)] || 'text/plain', text: data.toString('utf8') });
      return { uri, digest: `sha256:${crypto.createHash('sha256').update(data).digest('hex')}`, size: data.length };
    });
    const uri = `skill://${name}/SKILL.md`;
    skills.push({ uri, frontmatter: frontmatterOf(files.get(uri).text, uri), resources });
  }
  return { skills, files };
}

module.exports = { loadSkills, EXTENSION };
