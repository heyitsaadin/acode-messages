# Acode Messages Plugin — Code Review

**Review date:** 2026-12-02  
**Repository:** [heyitsaadin/acode-messages](https://github.com/heyitsaadin/acode-messages)  
**Review type:** Source-code review of the default branch and selected critical paths  
**Overall plugin assessment:** Strong feature coverage and modular structure, with important privacy, key-management, reliability, and testing work remaining.

> This document records review findings and recommendations. It is not a penetration-test report or a claim that every possible code path has been audited. Findings should be revalidated against the exact commit being prepared for release.

## 1. Executive summary

The plugin has a useful modular foundation: the main plugin entry point delegates responsibilities to feature modules for networking, accounts, encryption, projects, and the outbox. That separation is a good basis for continued development.

The most important issue is that the encryption story is not consistent across message content and attachments. The reviewed DM text flow has encryption-related handling, but the attachment upload path sends media bytes to the backend without the same client-side end-to-end encryption. As a result, users should not be led to assume that private-message attachments have the same E2E privacy guarantees as encrypted DM text.

Other important concerns are local private-key storage, lack of a user-verifiable key identity process, resilience during account/conversation changes, polling load, and the lack of visible automated test scripts in the inspected package configuration.

## 2. Findings by priority

### P1 — DM attachments do not receive the same E2E protection as DM text

**Areas inspected:** `src/features/network.js`, `src/features/encryption.js`, and the corresponding backend media/message paths.

The reviewed text-message flow contains encryption handling, but the media/attachment flow uploads binary content to the server as media. The backend stores that content in `message_media`. This creates a privacy boundary mismatch: text may be encrypted before it reaches the server while voice, image, or file attachments may be readable by the service.

**Impact**
- Private attachments may be accessible to the backend/database layer.
- A user may reasonably assume that an encrypted DM protects its attached files too, when that is not currently demonstrated by the reviewed flow.
- Media links can create an additional exposure path if they are shared or logged.

**Recommended remediation**
1. Encrypt attachment bytes on the sending device before upload, using a per-message or per-attachment authenticated-encryption scheme.
2. Include the required decryption metadata (nonce, algorithm/version, key reference) in the encrypted message envelope, not in a publicly readable URL.
3. Decrypt only on authorized recipient devices.
4. Add tests proving that the server receives ciphertext rather than the original attachment bytes.
5. Update product documentation to explicitly state which content types are E2E encrypted until the implementation is complete.

### P1 — Private-key material is stored in browser-style local storage

**Area inspected:** `src/util.js` and the encryption/account key flow.

The reviewed utility storage wrapper uses `localStorage`-style JSON persistence. The private key material is stored as an exportable JWK in that storage path.

**Impact**
- Any script executing in the same plugin origin/context may be able to read the stored key material.
- A compromised plugin update, injected script, or other same-origin code could potentially expose keys.
- Exportable key material increases the impact of local storage compromise.

**Recommended remediation**
1. Prefer non-extractable Web Crypto `CryptoKey` objects where the runtime supports structured-clone persistence (for example, IndexedDB).
2. If the Acode runtime cannot safely persist non-extractable keys, document that limitation and consider a user-protected key store/passphrase design.
3. Avoid logging key material, serialized JWKs, plaintext, or decryption errors containing sensitive data.
4. Add key migration/versioning logic before changing the storage format.
5. Provide a clear recovery and device-replacement story; do not silently discard keys.

### P1 — No user-verifiable identity check for encryption public keys

**Areas inspected:** `src/features/encryption.js` and account/key exchange paths.

The implementation uses ECDH and AES-GCM, which are appropriate building blocks, but the reviewed flow does not provide a user-facing safety-number, fingerprint, or equivalent verification process for a contact's public key. If the server can replace or substitute a public key, users have no independent way to detect that substitution.

**Impact**
- Users cannot reliably confirm that a public key belongs to the person they intended to contact.
- A compromised or malicious key-distribution service could undermine the intended E2E trust model.

**Recommended remediation**
1. Display a stable fingerprint/safety number for each contact or device.
2. Allow users to compare fingerprints out of band and mark a key as verified.
3. Notify users prominently when a previously seen key changes.
4. Maintain key history and define how device additions, revocations, and recovery affect trust.
5. Consider signed key bundles or transparency/auditing mechanisms as the project matures.

### P2 — Async requests should be isolated across account and conversation changes

**Areas to harden:** network requests and UI state transitions around account switching, conversation switching, retries, and outbox processing.

The review recommends explicitly guarding against a response started for one account or conversation being applied after the user has switched to another.

**Impact**
- Stale responses may update the wrong screen or account state.
- Queued retries may run with outdated credentials or context.
- Race conditions can cause confusing message state or accidental cross-account presentation.

**Recommended remediation**
1. Use abort/cancellation support where available when switching accounts or conversations.
2. Associate each request with an account/session generation and conversation ID.
3. Discard responses whose generation/context no longer matches the active state.
4. Ensure outbox entries are scoped to the correct account and recipient/conversation.
5. Test rapid account switching, conversation switching, logout during upload, and retry after reconnect.

### P2 — Frequent polling may become expensive as usage grows

**Area inspected:** message refresh/network polling flow.

The reviewed client polls at approximately 2.5-second intervals. This is simple and can be acceptable for an early deployment, but it increases request volume as active users and open clients grow.

**Impact**
- More serverless invocations and database reads.
- Higher backend cost and connection/query pressure.
- Potentially unnecessary battery and network use on mobile devices.

**Recommended remediation**
1. Use adaptive polling: back off when the app is backgrounded or idle, and poll more frequently only while a conversation is active.
2. Add jitter to avoid synchronized request bursts.
3. Use cursor-based incremental fetching so each poll retrieves only new events.
4. Consider a managed realtime transport or persistent event-delivery architecture when scale justifies it.
5. Instrument request rate, response latency, database time, and mobile battery/network impact before selecting a replacement.

### P2 — Automated test coverage is not visible in the inspected package setup

**Area inspected:** `package.json` and repository test/build configuration.

The inspected package configuration exposes build/watch scripts but no dedicated test script. This does not prove that no tests exist anywhere in the repository; it means an automated test workflow was not evident in the reviewed configuration.

**Recommended remediation**
Add automated tests for:
- Encryption/decryption round trips and tampered ciphertext rejection.
- Key generation, persistence, rotation, missing keys, and recovery.
- DM attachment encryption before upload.
- Account switching and stale-response cancellation.
- Outbox retry, duplicate prevention, offline recovery, and failed uploads.
- Message parsing and malformed server responses.
- Build output and release archive contents.

Add CI that runs linting (if configured), tests, and the production build on every pull request.

### P3 — Release artifact and build reproducibility should be checked

The review noted that the generated `main.js` artifact was not available through the inspected file fetch. This may be expected if it is generated during packaging; it is not by itself evidence of a release defect.

**Recommended remediation**
1. Confirm the documented release process generates the bundle from source.
2. Verify that the packaged plugin archive contains the generated entry point and all required assets.
3. Build from a clean checkout in CI and test the resulting archive in Acode.
4. Record the build command and required tool versions in the README or release workflow.

## 3. Positive observations

- Feature responsibilities are split into modules rather than being concentrated in one large file.
- The encryption implementation uses established primitives (ECDH and AES-GCM) rather than inventing a custom cipher.
- The project has dedicated handling for accounts, projects, and queued/offline message delivery.
- The plugin has a build workflow, which is a useful foundation for reproducible releases.

These strengths are worth preserving while addressing the risks above.

## 4. Documentation and product-claim recommendations

- Clearly distinguish E2E-encrypted DM text from attachments until attachment encryption is implemented and tested.
- Explain the trust model for public-key distribution and what users can/cannot verify.
- Document where private keys are stored, what happens on device loss, and how key recovery works.
- Document polling behavior and offline/outbox semantics.
- Keep the README version, `plugin.json` version, release tags, and published artifacts synchronized. The reviewed README version badge appeared inconsistent with the `plugin.json` version (`1.17.4`); confirm and correct the intended version source.

## 5. Suggested implementation order

1. **First:** make DM attachment encryption consistent with DM text, or clearly label attachments as not E2E encrypted until fixed.
2. **Second:** improve private-key storage and add public-key fingerprint verification/change warnings.
3. **Third:** harden account/conversation switching and outbox isolation.
4. **Fourth:** add automated tests and CI coverage for security- and reliability-critical flows.
5. **Fifth:** reduce polling overhead and validate clean release packaging.

## 6. Review limitations

This was a source review of selected plugin files and critical paths. It did not include:
- Running the plugin in Acode on a device.
- Dynamic analysis, fuzzing, or a penetration test.
- Verification of every UI and network code path.
- Inspection of production credentials, hosting configuration, or live database contents.
- A formal cryptographic protocol review.

Treat the findings as engineering review items to validate and resolve, not as a certification or guarantee of security.

## 7. Plugin review score

| Area | Review score |
|---|---:|
| Feature completeness | 9/10 |
| Plugin architecture | 8/10 |
| Security and privacy | 6/10 |
| Reliability and testing | 5/10 |
| Documentation | 6/10 |

**Overall plugin assessment: 7.5/10.** This is a subjective engineering assessment, not a benchmark. The score reflects good feature and architecture foundations, offset by the attachment-encryption gap, key-trust/storage concerns, and limited visible automated testing.
