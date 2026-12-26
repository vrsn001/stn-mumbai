# Play Console: Data safety answers

These match what version 1.7.0 (code 17) does. Check them again if a new feature contacts a server.

**Privacy policy URL:** https://stn-mumbai.vercel.app/privacy.html (live once the website is deployed)

## Overview questions

| Question | Answer | Why |
| --- | --- | --- |
| Does your app collect or share any of the required user data types? | Yes | Optional rider reports, place searches and the satellite map leave the phone. |
| Is all data encrypted in transit? | Yes | Every request uses HTTPS. |
| Can users create an account? | No | There are no accounts. |
| Can users ask for their data to be deleted? | No | Reports carry no identity and expire within 45 minutes. |

## Data types to declare

| Data type | Collected | Shared | Optional | Purpose | What it is |
| --- | --- | --- | --- | --- | --- |
| Location: approximate | Yes | Yes | Yes | App functionality | A station in a rider report. The map area sent to Esri when the satellite map is centred on the rider. |
| App activity: in-app search history | Yes | Yes | Yes | App functionality | Words typed in station search, sent to Photon (komoot) to find places. |
| App activity: other user-generated content | Yes | No | Yes | App functionality | Crowd, delay and "I'm on this train" reports. |

Do **not** declare precise location as collected. GPS is read and used only on the phone, and Google does not count on-device use as collection.

Nothing else applies: no name, email, contacts, photos, payment details, device IDs, crash logs or analytics.

## Permissions Google will ask about

- **Foreground service, location:** the rider starts a trip alarm, locks the phone, and the app must know when their stop is near. Google asks for a short video: start a trip, lock the screen, show the alarm.
- **Full-screen intent:** only for the ringing stop alarm. Google limits this permission to alarm and calling apps, so describe STN. as a wake-up alarm for train stops.
- **Background location** is not requested.

## Before launch

- Satellite photos use Esri's older open address unless `VITE_ARCGIS_KEY` is set at build time. Get a key from ArcGIS Location Platform and confirm that the plan covers a public app.
- Back up the upload key folder `.stn-signing` in your user folder. Without it you must ask Google to reset the key.
