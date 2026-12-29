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
happens only when they and the browser suites pass against the released code. The deploy first refits
the stat model with the release's own code, because the one on `main` may come from unreleased model
changes. Data the released code rejects stays on `main` and ships with the next release; the run
summary says which happened. A failed refresh leaves the site and `main` unchanged. The data checks are the tests behind
`npm run check:data` in [package.json](../package.json). A push made with the workflow's token starts
no CI run, so the workflow's own validation stands in for it. A run started with the workflow's
manual **Run workflow** button refreshes even when the manifest shows no change, but it still asks for
the manifest first and refreshes only when that request succeeds.

If a newer release appears during validation or upload, the data deployment skips promotion and
explains why in its summary. The validated data remains on `main` for the next release or refresh.

Each scheduled run first asks GameTora's manifest whether any source file the snapshot uses has
changed, and refreshes only then; run `node scripts/refresh-data.ts --help` for the details. The skill
ratings refresh only within such a run. Requests to both sources follow the rules for
[source requests](data-quality.md#source-requests).

The workflow's switch is `switch.json` on the `source-requests` branch, which holds nothing else and is
never merged; its history shows each run that switched requests off and back on. `scripts/workflow-switch.ts`
switches it off before the `--due` check and back on after the push, only when every step succeeded and
no request process of the run left its local switch off. Any other ending leaves it off: a failed step
between the two, a timeout, a cancelled run, a rejected push to `main`. A later step records why, when it can, and
whether every request of the run finished cleanly. A separate
**Check the data sources** job then fails the run, so a run that leaves the switch off always fails; it
does not hold back the deploy, so the data of a run whose wiki requests stopped, which the refresh keeps, still ships.
A run that got as far as the refresh and leaves the switch off also uploads the data it fetched as the `fetched-data` artifact, kept
for 7 days: `gh run download <run id> -n fetched-data` puts it in place, so a fix can be tested on it before resuming.

While the switch is off after a recorded failure, scheduled runs (not manual ones) end at **Check the source switch** without failing,
and its summary says why and when requests may resume; from 3 days after the failure they fail there as a reminder.
A run that finds the switch off with no failure recorded, as after a runner died, fails at **Switch source requests
off** and records the time. To resume, run the workflow by hand with **Resume source requests** ticked once requests
may resume: an hour after the failure when the fetch (`npm run refresh:data`) finished cleanly and a later step
failed, as when only `npm test` failed, otherwise a day after it, or later if a source sent Retry-After. The run then refreshes as a manual run does. A branch that does
not exist counts as on, so deleting it switches requests on without the wait. The workflow's token must be allowed
to push that branch.

Known limits of the workflow's switch, accepted as they are:

- If the runner dies, or the step that records why cannot push, after a site sent a Retry-After, the
  wait is lost: the branch keeps only the run's switch-off record, and a resume is allowed a day after
  the next run finds the switch off.
- A failure outside the steps from **Switch source requests off** to **Switch source requests back on**,
  such as the checkout before them or the deploy job after the refresh job, leaves the switch on.
- Re-running a workflow run from before the branch switch was introduced does not consult it.

GitHub can start scheduled runs hours late, which only delays a refresh. An outage or a refresh the
importer rejects shows as one failed run, then as the reminder, until someone resumes requests.

GitHub can
[disable scheduled workflows after 60 days without repository activity](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/disabling-and-enabling-a-workflow);
re-enable the update workflow in Actions if the repository has been idle.
