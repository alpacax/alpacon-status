# Alpacon status

[Alpacon status](https://status.alpacax.com) shows current availability in Asia Pacific (AP1), the United States (US1) and across all regions. Choose English or Korean, or link directly with `?lang=en` or `?lang=ko`. Times and calendar days use UTC.

The page refreshes every minute and when you return to the tab. Missing, invalid or stale checks leave current availability unknown. An outage outside an announced window takes priority over maintenance. Select a day in the last 90 days to see times, downtime and gaps in coverage. Use Tab to reach each row and the arrow keys to move between days. Totals exclude downtime inside announced windows.

## Posting maintenance

Open a GitHub issue using the **Planned maintenance** template. Keep the `maintenance` label. Replace the example in the first HTML comment of the issue body.

```html
<!--
start: 2027-01-14T17:00:00Z
end: 2027-01-14T18:00:00Z
components: ai, ap1-api
-->
```

Use UTC timestamps ending in `Z`. List each affected service once, separated by commas.

| Group | Component IDs |
| --- | --- |
| Asia Pacific | `ap1-api`, `ap1-commands`, `ap1-sessions` |
| United States | `us1-api`, `us1-commands`, `us1-sessions` |
| All regions | `console`, `ai`, `packages`, `docs`, `website` |

Write the impact in English below the comment. The page generates the title from the components and times. The build checks the author's repository permission and accepts writers, administrators and the designated automation bot. Check the workflow log for skipped issues. Correct the comment and save the issue to rebuild.

Close a notice to cancel it or end maintenance early. Keep the label on completed notices so their windows remain available for the history bars. Removing the label or deleting the issue removes the window from history.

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

Set the repository variable `STATUS_URL` to the public feed URL. The publishing workflow rebuilds the site and reads maintenance issues on issue changes, page changes on `master` and manual dispatch. It replaces the contents of `gh-pages`. The original Upptime records remain in `history/`.

To restore Upptime, revert the pull request that replaced it. After the revert reaches `master`, run **Static Site CI** from the Actions tab and check the custom domain.
