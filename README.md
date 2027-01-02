# Alpacon status

[Alpacon status](https://status.alpacax.com) shows current availability for the United States (US1), Asia Pacific (AP1) and Shared services. Choose English or Korean, or link directly with `?lang=en` or `?lang=ko`. Times and calendar days use UTC.

The page refreshes every minute and when you return to the tab. Missing, invalid or stale checks leave measured availability unknown. If the status feed has never loaded, the page says that history is unavailable. Later failures leave the last measured history visible.

If a notice refresh fails, the page keeps the last notices it read during this visit and shows when it loaded them. The headline uses notices for up to five minutes after a successful load. If the list is older or has never loaded, the page cannot give an all-clear or say that everything else is working.

An outage outside an announced window takes priority over maintenance. A label beside a service shows a current outage, downtime during maintenance or a missing check. Automatic notices name the service and show when the outage began. Notice titles and descriptions stay in English. Times and maintenance labels use the page language.

## Reading the history

The page shows 90 days including today, or 30 days at widths of 800 pixels or less. The axis, totals and legend cover the visible days. Only states in those days appear in the legend. The first measurement date comes from `started_at` and appears once under the heading until the feed covers the whole period.

A thin horizontal line marks a day before measurements began. An orange lower third marks less than 30 minutes of unplanned downtime. The top stays blue unless at least a minute went unchecked. In that case, stripes show whether checks confirmed any working time that day. The accessible label and legend include both the short outage and the gap in checks. At 30 minutes of unplanned downtime the bar turns orange with a gap in the middle. The page adds the intervals before rounding. Totals list unchecked time and planned downtime separately.

Select a day to see durations and times for outages, maintenance and gaps in coverage. Intervals within one displayed minute show the time once. Use Tab to reach each row and the arrow keys to move between days. On a phone, use the previous and next buttons. Resizing keeps the selection while the date remains visible.

## Posting notices

Open a GitHub issue with the appropriate template. Replace the placeholders in the first HTML comment. Write the impact in English below the comment. A person with write access adds the matching label when the notice is ready. The workflow checks the issue author's repository permissions. It accepts writers, administrators and the designated automation bot. It does not check who applied the label.

### Planned maintenance

Use **Planned maintenance** and the `maintenance` label. Include all three fields.

```html
<!--
start: 2027-01-14T17:00:00Z
end: 2027-01-14T18:00:00Z
components: ai, ap1-api
-->
```

The page lists affected regions or services above the times and marks each window **In progress** or **Upcoming**. Only the part of the window after issue creation counts as planned. Close the issue to cancel the window or end it early. Leave the label on completed windows so they remain in history for 91 days.

After maintenance ends, do not extend the window or add services to the issue. That would count past downtime as planned. Post a new notice instead.

### Ongoing outages

Use **Ongoing outage** and the `outage` label. Write the heading in the issue title. Include a start time. Omit the components line if the checks do not cover the affected feature.

```html
<!--
start: 2027-01-14T05:47:00Z
components: ap1-commands
-->
```

An open notice changes the headline and replaces automatic notices for the listed components. Close it when service returns. The notice disappears. Only measurements and announced maintenance affect the bars and totals.

An open notice without components hides the region summary. If it is the only outage and the notice list is fresh, the English headline uses the issue title. The Korean view shows that title below its Korean headline.

### Component IDs

Use UTC timestamps ending in `Z`. List each affected service once, separated by commas.

| Group | Component IDs |
| --- | --- |
| United States | `us1-api`, `us1-commands`, `us1-sessions` |
| Asia Pacific | `ap1-api`, `ap1-commands`, `ap1-sessions` |
| Shared services | `console`, `ai`, `packages`, `docs`, `website` |

## Local checks

Use Node.js 24. The build takes the public HTTPS status JSON URL as its argument. The example below uses the address intercepted by the browser tests. Run the commands from the repository root.

```sh
node --test
node scripts/build.js https://example.org/v1/status.json
uv run --with playwright==1.64.1 python3 -m playwright install chromium --only-shell
uv run --with playwright==1.64.1 python3 test/browser.py
```

Add `--shots` to the last command to capture the example screens. For a local server, build with the live feed URL and run `python3 -m http.server --directory dist`. The local build starts with an empty notice list.

## Publishing and rollback

Before merging, create the `outage` label in `alpacax/alpacon-status`. Set the repository variable `STATUS_URL` to the public feed URL in both `alpacax/alpacon-status` and `alpacax/alpacon-status-dev`.

Add `components:` to #18, #17 and #14 before merging. List only the services the original work affected. Updating #17 and #14 is a one-time exception to the rule against adding services after maintenance ends. Both windows predate the first measurements.

GitHub deletes the branch on merge. Immediately after merging, dispatch **Preview status** in `alpacax/alpacon-status-dev` with `ref=master`. The preview restores the selected ref on each site rebuild.

Publish status rebuilds the site on changes to labeled notices, removal of a notice label, page changes on `master` and manual dispatch. It replaces the contents of `gh-pages`. The original Upptime records remain in `history/`.

If only **Report skipped notices** fails, the workflow has already published the page with the valid notices. Find the issue numbers in the build log, fix those notices and save the issues to rebuild.

If the new page fails to load or shows the wrong status, revert the pull request immediately. Once the revert reaches `master`, run **Uptime CI** and wait for the old checks to finish. Then run **Static Site CI** and verify the restored site at the custom domain.
