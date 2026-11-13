# Transcription providers for TBD-06 (research note, 2026-11-14)

Goal: transcribe consented voice notes from Indian college groups, in Indian English and Hinglish, full of names, nicknames and places. Nothing is integrated yet. The app talks only to the `Transcriber` interface (`packages/shared/src/providers/transcriber.ts`); the worker picks the implementation from `TRANSCRIBE_PROVIDER`.

**How sure:** prices come from each provider's official pricing page, read on 2026-11-14 (they change often; check again before deciding). ✅ = read on an official page. ⚠️ = not confirmed from an official source; check it before relying on it.

| | Sarvam AI (Saaras v3) | Deepgram (Nova-3 Multilingual) | ElevenLabs (Scribe v3 / v2) |
| --- | --- | --- | --- |
| Batch price | ✅ ₹0.49/min pay-as-you-go (₹0.41–0.45 on paid plans), ex-GST, billed per second. About ₹29/hour. | ✅ $0.0052/min multilingual ($0.0043 monolingual), billed per second. About $0.31/hour. | ✅ $0.20/hour. |
| Name/place hints | ⚠️ not checked | ✅ Keyterm Prompting add-on, $0.0013/min | ✅ Keyterm prompting add-on, $0.05/hour |
| Speaker labels | ✅ Diarization: ₹0.59/min | ✅ Included | ⚠️ not checked |
| Hindi | ✅ Built for Indian languages | ⚠️ Hindi is in Nova-3's 10 code-switching languages (third-party sources and a Deepgram changelog title; not read in Deepgram's own docs) | ⚠️ Advertised on Scribe's Hindi pages (seen in search results only, not read) |
| Hinglish (mixed in one sentence) | ⚠️ Saaras is advertised for code-switching, but no Hinglish benchmark found | ⚠️ Code-switching across those 10 languages, per third-party sources | ⚠️ No claim found |
| Data retention | ⚠️ Docs and marketing say zero retention by default and a per-workspace retention setting, with "No retention (0 days)" for model APIs. Enterprise terms not read. | ⚠️ Per Deepgram docs, opted-out requests are kept only as long as processing needs | ⚠️ Zero Retention Mode (`enable_logging=false`) is for selected **Enterprise** customers only |
| Used for training? | ⚠️ Marketing pages: "never used for model training". One third-party summary of the terms says training is allowed. | ⚠️ Only audio in the Model Improvement Partnership Program is used for training. Opt out per request with `mip_opt_out=true`. Whether new accounts are in or out by default is unconfirmed, and opting out may change the price. | ⚠️ A third-party review says no training on Enterprise customers' data. Nothing official found. |
| Data stays in India | ✅ Indian company (where it hosts is not checked) | ⚠️ not checked | ⚠️ Data kept in India is Enterprise-only |

## What this means

- **Cost is small either way.** A pilot book has about 30 minutes of finished audio, built from perhaps 2–3 hours of raw voice notes. That costs roughly ₹90 (Sarvam), $0.60–1 (Deepgram) or $0.60 (ElevenLabs) per book. Cost will not decide this; accuracy and privacy will.
- **Privacy is the deciding check** (consent, DPDP). Before any real recording is sent, get it in writing that audio is **not used for training** and is **deleted after processing**. For Deepgram, always send `mip_opt_out=true`. For ElevenLabs, zero retention needs an Enterprise contract.
- **Shortlist to test:** Sarvam (built for Indian speech and Hinglish, priced in rupees, Indian company) and Deepgram (cheap, has name hints, documented opt-out). Keep ElevenLabs as a third if both miss names.

## How to test (before choosing)

1. Collect 10–15 consented voice notes (1–3 minutes each) from friends who agree in writing. Include English, Hinglish, a noisy room, and lots of names, nicknames and places.
2. Write a correct transcript by hand for each.
3. Run each provider with the same hints (people's names and places from the project).
4. Score each one: (a) names and places right, out of the total; (b) overall word errors; (c) how many words a speaker had to correct in the app. Names count most.
5. Record the result and the provider's written data terms in `docs/decisions.md` as the answer to TBD-06.

## Sources

- Sarvam pricing (official): https://docs.sarvam.ai/api/getting-started/pricing
- Sarvam changelog, Saaras v3 as default STT model: https://docs.sarvam.ai/changelog
- Sarvam data retention docs: https://docs.sarvam.ai/api/platform/data-retention
- Sarvam STT API page (training and retention claims): https://www.sarvam.ai/try/speech-to-text-api
- Sarvam privacy policy: https://sarvam.ai/privacy-policy
- Deepgram pricing (official): https://deepgram.com/pricing
- Deepgram Model Improvement Partnership Program: https://developers.deepgram.com/docs/the-deepgram-model-improvement-partnership-program
- Deepgram Hindi support changelog: https://deepgram.com/changelog/hindi-support
- Nova-3 code-switching languages (third-party): https://convertaudiototext.com/blog/deepgram-nova-3-explained
- ElevenLabs API pricing (official): https://elevenlabs.io/pricing/api
- ElevenLabs Zero Retention Mode: https://elevenlabs.io/docs/eleven-api/resources/zero-retention-mode
- ElevenLabs Hindi STT: https://elevenlabs.io/speech-to-text/hindi
- ElevenLabs India data residency: https://elevenlabs.io/blog/introducing-india-data-residency
