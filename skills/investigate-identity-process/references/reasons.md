# Why a process ends without success

Truora gives the reason as a code. Its documentation names the codes and explains few of them, so for one that is not here say its name and what it suggests, not more.

## Declined: the document

| `declined_reason` | What to tell the user |
| --- | --- |
| `blurry_image` | The photo cannot be read. Another one, in good light and without glare |
| `front_document_not_found`, `reverse_document_not_found` | That side of the document was not in the photo |
| `document_not_recognized` | It is not a document this validation takes. Check the country and the kind of document the flow asks for |
| `document_has_expired` | They need a valid one |
| `document_is_a_photo_of_photo`, `document_is_a_photocopy` | They must photograph the document itself, not a screen or a copy |
| `ocr_failed`, `missing_…` | A field could not be read. Try again with a sharper photo |
| `invalid_curp`, `invalid_qr_content` | That part of the document is not valid or could not be read |
| `data_not_match_with_government_database` | The document says one thing and the registry another. Compare the data in the log |
| `government_database_unavailable` | The registry did not answer. It is not the person's fault: try later |
| `underage` | The person is a minor |
| `possible_fraud`, `traces_of_tampering` | Signs that the document was altered. The user reviews it |

## Declined: the face

| `declined_reason` | What to tell the user |
| --- | --- |
| `similarity_threshold_not_passed` | The face and the photo of the document are not alike enough |
| `passive_liveness_verification_not_passed`, `liveness_verification_not_passed` | It could not tell that a live person was there. Try again in good light, looking at the camera |
| `no_face_detected` | No face in the picture |
| `photo_of_photo` | It was a picture of a picture |
| `fraudster_face_match_in_client_collection`, `risky_face_detected` | The face matches one marked as a risk. The user reviews it |

## Declined: the rest

| `declined_reason` | What to tell the user |
| --- | --- |
| `wrong_verification_code` | The code sent by phone or email was typed wrong |
| `geolocation_denied`, `unwanted_camera_permissions` | They did not let the browser use the location or the camera |
| `vpn_detected` | They must turn the VPN off |
| `consent_denied` | They did not accept the data authorization |
| `max_retries_reached` | They ran out of attempts. Look at the validations for the reason of each one |
| `abandoned_without_using_retries` | They left while they could still try again |
| `process_started_late` | They opened the link too late |
| `canceled`, `validation_expired`, `not_used` | It was cancelled, ran out of time or was never used |

## Expired

The reason names what was still missing when the time ran out:

- `document_validation_not_started`, `face_validation_not_started`, `phone_validation_not_started`, `email_validation_not_started`, `electronic_signature_validation_not_started`: they never began that step.
- `input_file_not_uploaded`: they began and did not send the photo or the video.
- `data_authorization_not_provided`, `geolocation_not_provided`: they stopped at that question.
- `validation_not_performed`, `pending_validation_methods`: a step was left halfway.
- `manual_review_expired`, `manual_review_not_performed`: it waited for a review that nobody did. This one is on the user's side, not the person's.

A new link is enough for most of them. When many people expire at the same step, look at the flow's `time_to_live` and at what that step asks for.
