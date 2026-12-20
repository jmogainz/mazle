# Mazle Archive · $5 web unlock

Daily and the three previous New York dates remain free. Older saved puzzles require a signed-in account with archive_access. One payment grants archive_access and ads_removed indefinitely. The menu links to /archive. A player who chooses a saved date returns to /play/YYYY-MM-DD after the server confirms access. Unavailable dates are disabled. The archive uses the stored puzzle from KV or Postgres. It does not regenerate old Daily puzzles.

## Before release

1. Verify Daily in Classic and archived play in Trail against the target schema. Check results history for both modes.
2. Run `node scripts/archive-coverage.mjs` in a read-only environment with DB_URL and KV_REST_API_URL plus KV_REST_API_TOKEN. This reports date coverage from launch through yesterday using Postgres and Redis key existence. Exit 2 means gaps or missing Redis credentials. Check actual boards at the boundaries and a sample of older months. Restore missing originals from a trusted backup before advertising a complete collection.
3. Configure the canonical origin via AUTH_URL or NEXTAUTH_URL. Verify Google and any enabled Apple sign-in round trips from a locked date. Test signed-out, owned, canceled, delayed and successful checkout, and access on another device.
4. Use a dedicated active one-time USD 500-cent Stripe price for Archive + No Ads. The test lookup key is mazle_archive_usd_5_once. Set STRIPE_ARCHIVE_PRICE_ID_LIFETIME to its ID for the matching environment. Retain STRIPE_ARCHIVE_PRICE_ID_MONTHLY for existing billing events only. No monthly checkout is offered. Do not reuse the old $9.99 price. Stop creating old sessions and reconcile or expire outstanding sessions before switching prices. The new webhook ignores the old price and metadata. Check delayed payments separately to avoid leaving paid users without access.
5. Configure STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET in the matching environment. Stripe should send checkout.session.completed and checkout.session.async_payment_succeeded to /api/stripe/webhook. Retain existing subscription lifecycle events. The handler expects the configured USD price, $5 total and paid status. Verify currency conversion and tax settings before accepting payments. Test signed delivery and retries with a real Stripe sandbox endpoint. Do not publish sandbox secrets or send test events to production.
6. Check Stripe against purchases and entitlements after release. Refunds and disputes require manual review. Decide the refund policy before launch. The tests do not cover automatic refunds or customer support flows.

## Local test

Use a disposable loopback Postgres database only. Apply the project schema including schema_version. Run the app with that DB_URL, a local NEXTAUTH_URL on 127.0.0.1, test AUTH_SECRET, a matching Stripe test key and test price, and a disposable webhook signing secret. Run `MAZLE_DISPOSABLE_DB=1 node scripts/test-archive-checkout.cjs` with the same environment. It creates synthetic users and data, opens and expires a real Stripe test session without paying, and signs simulated webhook events locally. Discard the database afterward. Browser tests used test puzzles and mocked /api/me with a real signed local cookie for server access.

## Measure the launch

Start at $5 once. Keep the free window unchanged while testing the offer. Use `psql -v archive_price=PRICE_ID -f scripts/archive-sales.sql` on the intended database for aggregate active and returning browsers, buyers and gross before refunds over the last 28 complete New York dates. This is a baseline, not a conversion funnel. Compare returning players before and after release. Use Stripe for actual fees, refunds and completed payments.

For a subsequent experiment, measure unique locked-date viewers, sign-in completions, checkout starts and paid accounts. Test placement after Daily completion against menu-only discovery before changing price. If many people start checkout but few pay, investigate billing friction. If few reach checkout, examine archive discovery and sign-in first. Judge price using net revenue per exposed player alongside return rate. No extra tracking added here.
