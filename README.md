# Assignment Tracker

One master list of every assignment from every class, sorted by deadline. It reads a student's Canvas calendar feed every hour and runs free inside a Google account, with no server to maintain.

![Assignment list with a 14-day strip, class filters and sample assignments](screenshot.png)

*Screenshot uses sample data.*

## Features

- **Hourly Canvas sync.** Adds new assignments and updates deadlines that move, without losing what is already checked off.
- **14-day strip.** Shows which days are busy, colored by class.
- **Syllabus paste.** Turns lines like `Midterm, Feb 18 6pm` into dated items, with a preview before saving.
- **Manual items.** Covers work posted outside Canvas.
- **Optional morning email.** Lists work that is overdue or due within 3 days.
- **Works on desktop and phone**, in light and dark mode.

## How it works

```
Canvas calendar feed (.ics)
        |  hourly trigger
        v
Code.gs: parse, then merge by assignment ID
        |
        v
Google Sheet (storage)  <-->  Index.html (web page)
```

| File | Role |
|---|---|
| `Code.gs` | Google Apps Script backend: feed parser, merge logic, storage, scheduled jobs |
| `Index.html` | The whole interface in plain HTML, CSS and JavaScript |

### Design decisions

- **Calendar feed instead of the Canvas API.** University API tokens can require a formal review. The feed is available to each student directly.
- **Merge instead of overwrite.** Each sync matches items by ID, so a renamed or rescheduled assignment updates in place and keeps its done mark.
- **Flag instead of delete.** If an upcoming assignment disappears from Canvas, it stays on the list with a note, because a missing item may only have lost its due date.
- **One change at a time.** A script lock stops an hourly sync and a click from overwriting each other.

## Setup

1. Create a blank Google Sheet and open **Extensions > Apps Script**.
2. Paste `Code.gs` into the default script file.
3. Add an HTML file named `Index` and paste in `Index.html`. Save both.
4. Select `getState`, click **Run**, and approve the permissions.
5. Choose **Deploy > New deployment > Web app**. Set "Execute as" to **Me** and access to **Only myself**.
6. Open the web app link and paste in your feed link from **Canvas > Calendar > Calendar Feed**.

The time zone is set by `TZ` at the top of `Code.gs` and near the start of the script in `Index.html`.

## Privacy

The feed link is private, so treat it like a password. It is entered in the app and kept in the script's own settings, never in this code. Keep the web app set to "Only myself" and do not share edit access to the sheet.

## Limits

- The feed does not say what has been submitted, so finished work is checked off by hand.
- Assignments without a due date may not appear.
- The feed covers about 30 days back and one year ahead. Older items stay in the sheet once synced.
