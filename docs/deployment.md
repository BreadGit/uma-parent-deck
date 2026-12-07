# Deployment

[CI](../.github/workflows/ci.yml) runs the unit tests and the build on every push to `main`, adds
the browser suites for pull requests, manual runs and `v*` tags, and deploys a release when a `v*`
tag is pushed: the tagged build goes to Cloudflare Workers Static Assets.
[wrangler.jsonc](../wrangler.jsonc) owns the site configuration. The runner image is pinned and
[Dependabot](../.github/dependabot.yml) proposes action, npm and Python updates. The site needs no application server; screenshots and saved choices stay in the
browser.

## Releases

`main` is the working branch; pushing it publishes nothing. A release is a calendar version
`YYYY.MM.N`, where `N` counts that month's releases from 1: `2026.10.1`, `2026.10.2`, `2026.11.1`.
The release version carries no compatibility meaning; the share-link format and the saved-state
migration carry their own versions ([sharing](sharing.md)). Cut a release from a validated `main`
commit. Pushes to `main` skip the browser suites, so first run CI manually on `main` and wait for it to pass;
a failure on GitHub's runners then costs no version number, since tags cannot be moved or deleted:

```sh
gh workflow run ci.yml --ref main   # runs the browser suites too; watch it with gh run watch
npm version 2026.10.1   # writes package.json, commits, and tags v2026.10.1
git push --follow-tags
```

The page footer shows this version and the data snapshot date, so the live site states what it runs.
[CI](../.github/workflows/ci.yml) validates the tag again and deploys it only while it remains the
newest release tag on origin. Superseded builds finish with a skip summary; they do not replace a
newer release. The deploy also refuses a tag whose commit is not on `main`. Historical tags whose
CI definitions predate this guard remain unguarded when their workflows are rerun.
Each deploy uploads a Worker version labelled with the tag (`node scripts/deploy.ts --help`), so the
Cloudflare dashboard's version list names releases and data refreshes.
The tag list is the release history; no GitHub release or release notes are written. To redeploy the
latest release, run the CI workflow manually on its tag. For an intentional return to an earlier
upload, use `npx wrangler rollback` (`npx wrangler rollback --help`) instead of rerunning a historical
tag's workflow. Future automatic release or data deployments can replace that rollback.

Repository rulesets keep `main` and `v*` tags from being force-pushed, moved or deleted, and the
`production` environment accepts deployments only from `v*` tags and from `main`, which the data
update uses. Both are repository settings, not
files in this checkout.

## Cloudflare

GitHub Actions needs the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
Scope the token's **Edit Cloudflare Workers** permissions to the hosting account. Before the first
deploy, register the account's workers.dev subdomain once in the Cloudflare dashboard; **Workers &
Pages** asks for one on first use. CI deploys to that subdomain.

## Game data updates

[Update game data](../.github/workflows/update-data.yml) runs on a schedule with no review step. When
the refreshed snapshot differs, it commits the data to `main` and deploys it onto the latest `v*`
release's code, so production carries the newest data without waiting for a release. The tests and
the build gate both steps: `main` receives only data that passes them against `main`, and the deploy
happens only when they and the browser suites pass against the released code. Data the released code
rejects stays on `main` and ships with the next release; the run summary says which happened. A
failed refresh leaves the site unchanged and changes `main` at most by the request records below. The data checks are the tests behind
`npm run check:data` in [package.json](../package.json). A push made with the workflow's token starts
no CI run, so the workflow's own validation stands in for it. The workflow's manual **Run workflow**
button forces a refresh.

If a newer release appears during validation or upload, the data deployment skips promotion and
explains why in its summary. The validated data remains on `main` for the next release or refresh.

Each scheduled run first asks GameTora's manifest whether any source file the snapshot uses has
changed, and refreshes only then; run `node scripts/refresh-data.ts --help` for the details. The skill
ratings refresh only within such a run. Requests to both sources follow the limits in
[source requests](data-quality.md#source-requests), and while a stop is in force for a source, the run
makes no request to it. A GameTora answer that stops requests fails the refresh. One from the wiki keeps
the cached ratings, so the refresh carries on and its data is committed and deployed as usual. After the `--due` check and the
refresh, whether or not they failed, `scripts/keep-request-records.ts` pushes the two sources' request
records to `main` when the run changed them; the data commit leaves them out, and each run checks out
`main`'s tip so a queued run sees them. A separate **Check the data sources** job then fails the run when a
refusal is in force for either source, a source began a wait in this run, a wiki pending value conflicts
with `main`'s, the wiki cache or a pending value stops requests, or the records could not be kept, so a stop always ends in a failed run; it does not hold
back the deploy. GitHub can start scheduled runs hours late,
which only delays a refresh. An outage or a refresh the importer rejects shows as a failed run until it is
resolved.

GitHub can
[disable scheduled workflows after 60 days without repository activity](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/disabling-and-enabling-a-workflow);
re-enable the update workflow in Actions if the repository has been idle.
