# Sidewave

Sidewave is a responsive web app for one-to-one random video calls. The browser protects faces before sending video over WebRTC. The server manages email sign-in, UK pilot eligibility, matching, friends, reports, and blocks.

## Run locally

Use Node.js 22.14 or later. No package installation is needed.

```sh
npm run dev
```

Open http://localhost:3030. In this mode, verification codes appear in the local terminal. To test a call, open two independent browser profiles. Use two different email addresses and register in compatible communities, such as Men and Women. Allow both browsers to access the camera and microphone, or use browser test devices. Local data lives in `data/sidewave.sqlite`.

## Matching and privacy

| Registration community | Default matches |
| --- | --- |
| Men | Women, Trans women |
| Women | Men, Women, Trans women |
| Gay men | Gay men |
| Lesbians | Lesbians |
| Trans women | Men, Trans women, Women |

Both participants must select each other's community. The UK pilot gives every verified participant unlimited free matching. The private preview retains the earlier priority rules for testing. The public subscription model and any community-dependent terms need UK Equality Act review.

Find a match opens the camera and microphone with browser permission. The outbound video is composed from a locally processed canvas. When face detection is unavailable, the whole image is obscured. Each person can reveal or re-blur their own feed. Friendship needs two requests and leaves video privacy under each participant’s control.

The private preview uses non-explicit test calls. UK live mode verifies age and identity, requires separate opt-in from each user, and issues short-lived credentials for a managed LiveKit room. Regional eligibility comes from the trusted edge. Reports for harassment, suspected minors, and lack of consent remain available.

## UK pilot setup

1. **Operator review.** Review the India-side legal and investment position if applicable. Identify an eligible merchant and ask the host and payment provider to approve the exact two-way random model, including participant-controlled face blur, verified identities, live monitoring, and GBP renewals. £4.99/month is a price proposal. Checkout is unavailable in this version. [FEMA rules](https://rbi.org.in/scripts/bs_viewcontent.aspx?Id=5087) · [CCBill eligibility](https://ccbill.com/merchants)
2. **Safety operations.** Review Ofcom risk and access assessments, UK privacy obligations for matching and verification data, and complaint, appeal, retention, and moderation staffing requirements. The stored call consent timestamps and identity decision references do not replace any identity or written consent records required by underwriting. [Ofcom age assurance](https://www.ofcom.org.uk/online-safety/protecting-children/age-assurance) · [Mastercard merchant rules](https://www.mastercard.com/content/dam/mccom/shared/business/support/rules-pdfs/SPME-Manual.pdf) · [ICO special-category data guidance](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/lawful-basis/a-guide-to-lawful-basis/special-category-data/)
3. **Domain and sign-in.** Set `APP_ORIGIN` to the approved HTTPS web origin. Configure `AUTH_SECRET`, `RESEND_API_KEY`, and `EMAIL_FROM` using a verified domain. The private Sites preview can use its hosted account email. For self-hosted Node, run behind a trusted HTTPS edge that overwrites `X-Sidewave-Country` using its geolocation result, then set `UK_TRUST_EDGE_COUNTRY=1`. The Node listener binds to loopback. The Worker uses the platform’s trusted country metadata. Unknown regions and countries outside the UK fail closed for live matching.
4. **Identity verification.** Set `SIDEWAVE_MODE=uk` and connect Yoti using the credentials listed in `.env.example`. Start with `YOTI_ENVIRONMENT=sandbox`. Sandbox checks return a test result and cannot grant live access. Sidewave stores the provider session reference and verification outcome without copies of participants’ identity documents. [Yoti identity checks](https://developers.yoti.com/identity-verification/retrieve-checks)
5. **Managed media.** Deploy a private LiveKit server with TURN, TLS, private operator credentials, and **`room.auto_create: false`**. Verify closed rooms cannot be recreated with old tokens. Operator functions are `GET /api/moderator/rooms`, `POST /api/moderator/observe`, and `POST /api/moderator/stop`. They require the private `UK_MODERATOR_TOKEN` in the bearer header. Observe and stop accept `{"callId":"…"}`. Observation grants are receive-only and reveal the moderator’s presence to the media room. Set up the staff tooling, escalation process, and teardown checks before enabling real rooms. [LiveKit deployment](https://docs.livekit.io/transport/self-hosting/deployment/) · [LiveKit room server APIs](https://docs.livekit.io/reference/other/roomservice-api/)
6. **Stage and verify.** Use synthetic camera feeds and sandbox verification first. `npm run build` prepares the Sites Worker. The supplied migrations initialize the local SQLite database and the hosted D1 schema. Keep `UK_PILOT_LIVE=0` until hosting, live identity verification, staff coverage, and the operating and payment model receive the applicable approvals. The paid tier will require a separate provider integration and payment test.

The preview illustration was generated with ImageGen from a prompt for a candid, purple-lit webcam portrait of a smiling adult.
