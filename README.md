# Ask Ahead

**A storm is coming on a radiation day. Who do you ask, and when?**

External radiation for cancer is usually given on every weekday, for weeks. A winter storm can land on any of those trips. Ask Ahead compares the official storm alerts of the US National Weather Service with the patient's next trips. If a storm overlaps a trip, it says so in one sentence and gives the words to ask the clinic while someone at the desk can still answer.

- **Open it:** https://gennadiy0041.github.io/ask-ahead/
- **See it in a real storm:** [Minneapolis, February 20, 2023, 2:08 pm](https://gennadiy0041.github.io/ask-ahead/?replay=minneapolis&stop=1#/). Press “Later” once.
- **How often it works, and how often it fails:** https://gennadiy0041.github.io/ask-ahead/proof.html

Made for the CodeTheCure Winter Hackathon, category Patient Experience & Support, in January 2027.

## What happens at 2:09 pm

On Monday, February 20, 2023, a storm watch for Minneapolis started on Tuesday at 6 pm. A patient with a session on Tuesday at 2 pm would be home by then. At 2:09 pm the alert became a warning, and its start moved to 3 pm. Now the trip home was inside it, and the clinic desk was open for two more hours. That is the moment this page is for. It says:

> Hello, I have radiation on Tuesday at 2 pm. A winter storm warning starts at 3 pm, and I need to be home before then. Can you see me earlier that day? The warning also covers Wednesday and Thursday. What is your plan for those days? If I miss one, should it be rescheduled right away, or is a short wait safe?

The alerts are real. The patient and the clinic are made up.

## The rules

There is no AI in the page. The decision is a pure function, [`web/core/rules.js`](web/core/rules.js).

| The alert over a trip | What the page says |
|---|---|
| Warning: winter storm, blizzard, ice storm, lake effect snow, snow squall | Ask now |
| Warning, and the trip is today | Call before you leave |
| Winter storm watch | Ask today |
| Winter weather advisory | The alert is shown. No call is suggested |
| A warning or watch that misses every trip | "Alert nearby", with its times. Never "no alert" |
| No alert | "No winter storm alert right now", and when to look again. Never "safe" |
| The check failed, or is older than an hour | "I could not check", with a link to weather.gov and the clinic's saved plan. An old calm answer is never shown |
| The clinic has answered | The clinic's plan is shown. The page asks again only if the alert gets worse for the agreed trip |

"A warning or a watch means ask" is a choice of this project. It is not a rule of the National Weather Service or of any clinic.

The page states the patient's limit ("I need to be home before 3 pm") and lets the clinic choose the time. The first idea was to find a free hour automatically. The replay showed that a clear hour on the same day existed for only 36 of 126 questions, so the idea was dropped.

## Two clocks

An alert has two times: when the storm comes, and when people were told. Lists of past storms usually keep only the last version of an alert, and then everything looks as if it had been known from the start. [`web/core/vtec.js`](web/core/vtec.js) reads the original bulletins and keeps both, so `known(ledger, zone, now)` never uses a bulletin that came later than `now`. The live page and the replay share one set of rules.

Details that mattered:

- `expires` in the live data is when the bulletin lapses. `ends` is when the storm ends. Using the first one would hide a storm that is still coming.
- An upgrade removes the watch in the same bulletin that adds the warning.
- A start of `000000T0000Z` means "already in effect", and an end like that means "until further notice".
- Bulletins name zones in ranges, such as `NYZ012>014`.

## Results

Made-up sessions at 8, 10, 12, 2 and 4 o'clock on every weekday, November to March, four winters (2022–23 to 2025–26), in Philadelphia, Buffalo, Minneapolis and Boston. 8,380 sessions, 1,313 real bulletins.

| | Sessions | City-days |
|---|---|---|
| The trip met a warning that was out when leaving home | 127 | 33 |
| A warning or watch was already out at 4 pm on the clinic day before | 94 | 23 |
| Missed at that hour | 33 | 10 |
| of these, already out at 4 pm on the day before, a Sunday or a holiday | 14 | 3 |
| Known by 6 am on the day itself | 123 | 30 |
| Times the page said "ask" | 126 | 30 |
| of these, no warning or advisory in the end | 19 | 10 |

Sessions on one day share one storm, so they are not independent. An alert is not a missed treatment. 14 of the 33 misses led to one change: the page and the calendar reminder now also ask for a look on a Sunday or a holiday before a session.

Nothing here shows that asking early saves a treatment, or that a clinic can move a session.

## Run it

No dependencies. Node 20 or newer.

```
npm test          # all tests
npm run sim       # makes web/results.json again from data/history.json.gz
npx serve web     # or any other static server
```

`scripts/` downloads the bulletins again from the archive.

## Privacy

The plan stays in the browser. The ZIP code goes to Open-Meteo to find the town. The town's position, rounded to two decimals, goes to the National Weather Service. There is no account, no cookie and no analytics. The calendar reminder does not mention treatment, because calendars are often shared.

## Limits

- **Not medical advice. Not reviewed by a clinician. Not tested with patients. Not an official NWS product.**
- Live alerts cover the United States only.
- It is for radiation once a day. If there is a rule about the exact hour, it only asks what the plan is.
- Extreme cold is not judged. Other alerts that touch a trip are named, without advice.
- A web page cannot wake a closed phone. That is why there is a calendar reminder.

## Sources

- Alerts: [National Weather Service API](https://www.weather.gov/documentation/services-web-api) and the [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) archive. Places: [Open-Meteo](https://open-meteo.com/) with GeoNames data.
- Missed visits in winter, one center in western New York: [PMC11096828](https://pmc.ncbi.nlm.nih.gov/articles/PMC11096828/).
- What to do after a missed treatment: [American Cancer Society](https://www.cancer.org/cancer/supportive-care/coping-with-cancer-after-a-natural-disaster.html), revised 5 December 2025.
- Others who work on this: [Snow Day](https://github.com/TheerawitDev/snow-day), [WarmPath](https://github.com/hihoviv/warmpath), [PROACT-RT](https://geiselmed.dartmouth.edu/roas/wp-content/uploads/sites/126/2026/10/PROACT-RT_ASCO_QCS_Poster_Lichter.pptx.pdf).
- Typeface: [Atkinson Hyperlegible Next and Mono](https://www.brailleinstitute.org/freefont/), made by the Braille Institute for people who see poorly. Open Font License.

## Use of AI

The code, the tests and most of the research were done with an AI coding tool (Claude Code). I chose the problem and the idea, decided what goes in, and I answer for the result. No AI runs in the page.

MIT License. Gennadiy Kozlov, 2027.
