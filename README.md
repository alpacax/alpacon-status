# Alpacon status

[Alpacon status](https://status.alpacax.com) shows current availability in Asia Pacific (AP1), the United States (US1) and across all regions. Choose English or Korean, or link directly with `?lang=en` or `?lang=ko`. Times and calendar days use UTC.

The page refreshes every minute and when you return to the tab. Missing, invalid or stale checks leave measured availability unknown. Open outage notices still appear. An outage outside an announced window takes priority over maintenance. Select a day in the last 90 days to see times, downtime and gaps in coverage. Use Tab to reach each row and the arrow keys to move between days. On a phone, select a day and use the previous and next buttons. Totals show the first measured date until all 90 days have measurements. They list unchecked time and planned downtime separately.

## Posting notices

Open a GitHub issue with the appropriate template. Replace the placeholders in the first HTML comment. Write the impact in English below the comment. A person with write access adds the matching label when the notice is ready. The build accepts authors with write or admin permission and the designated automation bot.

### Planned maintenance

Use **Planned maintenance** and the `maintenance` label. Include all three fields.

```html
<!--
start: 2027-01-14T17:00:00Z
end: 2027-01-14T18:00:00Z
components: ai, ap1-api
-->
```

The page generates the heading from the components and times. Only the part of the window after issue creation counts as planned. Close the issue to cancel the window or end it early. Leave the label on completed windows so they remain in history for 91 days.

### Ongoing outages

Use **Ongoing outage** and the `outage` label. Write the heading in the issue title. Include a start time. Omit the components line if the checks do not cover the affected feature.

```html
<!--
start: 2027-01-14T05:47:00Z
components: ap1-commands
-->
```

An open notice changes the headline and replaces automatic notices for the listed components. Close it when service returns. The notice disappears. Only measurements and announced maintenance affect the bars and totals.

### Component IDs

Use UTC timestamps ending in `Z`. List each affected service once, separated by commas.

| Group | Component IDs |
| --- | --- |
| Asia Pacific | `ap1-api`, `ap1-commands`, `ap1-sessions` |
| United States | `us1-api`, `us1-commands`, `us1-sessions` |
| All regions | `console`, `ai`, `packages`, `docs`, `website` |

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

Set the repository variable `STATUS_URL` to the public feed URL **before merging**. Publish status rebuilds the site on changes to labeled notices, removal of a notice label, page changes on `master` and manual dispatch. It replaces the contents of `gh-pages`. The original Upptime records remain in `history/`.

The workflow publishes valid notices first and reports a failed run if it skipped any. Check the build log for issue numbers. Correct the issues and save to rebuild.

If **Publish status** fails after the switch, revert the pull request immediately. Once the revert reaches `master`, run **Uptime CI** and wait for the old checks to finish. Then run **Static Site CI** and verify the restored site at the custom domain.
