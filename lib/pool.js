'use strict';
// pool — does the same work over many things, a few at a time.
//
// `work` is called with each item and its place, never more than `most` at once, so a long list
// does not reach the API all together. The results come in the order of the items.
async function pooled(items, most, work) {
  const results = new Array(items.length);
  let next = 0;
  const one = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      results[i] = await work(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(most, items.length) }, one));
  return results;
}

module.exports = { pooled };
