/**
 * WebAuthn JSON <-> browser objects. Squawk speaks the JSON convention (base64url strings);
 * newer browsers convert natively, older ones need it done by hand.
 */

const toBuf = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));
const toB64 = (buf: ArrayBuffer | null) =>
  buf ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : undefined;

export function decodeAssertionOptions(pk: PublicKeyCredentialRequestOptionsJSON): PublicKeyCredentialRequestOptions {
  if ('parseRequestOptionsFromJSON' in PublicKeyCredential) {
    return PublicKeyCredential.parseRequestOptionsFromJSON(pk);
  }
  return {
    challenge: toBuf(pk.challenge),
    rpId: pk.rpId,
    timeout: pk.timeout,
    userVerification: pk.userVerification as UserVerificationRequirement | undefined,
    allowCredentials: (pk.allowCredentials ?? []).map(c => ({
      type: c.type as PublicKeyCredentialType,
      id: toBuf(c.id),
      transports: c.transports as AuthenticatorTransport[] | undefined,
    })),
    extensions: pk.extensions as AuthenticationExtensionsClientInputs | undefined,
  };
}

export function encodeAssertion(cred: PublicKeyCredential) {
  if ('toJSON' in cred && typeof cred.toJSON === 'function') return cred.toJSON();
  const r = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: toB64(cred.rawId),
    type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
    clientExtensionResults: cred.getClientExtensionResults(),
    response: {
      clientDataJSON: toB64(r.clientDataJSON),
      authenticatorData: toB64(r.authenticatorData),
      signature: toB64(r.signature),
      userHandle: toB64(r.userHandle),
    },
  };
}

export function decodeCreationOptions(pk: PublicKeyCredentialCreationOptionsJSON): PublicKeyCredentialCreationOptions {
  if ('parseCreationOptionsFromJSON' in PublicKeyCredential) {
    return PublicKeyCredential.parseCreationOptionsFromJSON(pk);
  }
  return {
    rp: pk.rp,
    user: { id: toBuf(pk.user.id), name: pk.user.name, displayName: pk.user.displayName },
    challenge: toBuf(pk.challenge),
    pubKeyCredParams: pk.pubKeyCredParams as PublicKeyCredentialParameters[],
    timeout: pk.timeout,
    excludeCredentials: (pk.excludeCredentials ?? []).map(c => ({
      type: c.type as PublicKeyCredentialType,
      id: toBuf(c.id),
      transports: c.transports as AuthenticatorTransport[] | undefined,
    })),
    authenticatorSelection: pk.authenticatorSelection as AuthenticatorSelectionCriteria | undefined,
    attestation: pk.attestation as AttestationConveyancePreference | undefined,
    extensions: pk.extensions as AuthenticationExtensionsClientInputs | undefined,
  };
}

export function encodeAttestation(cred: PublicKeyCredential) {
  if ('toJSON' in cred && typeof cred.toJSON === 'function') return cred.toJSON();
  const r = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: toB64(cred.rawId),
    type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
    clientExtensionResults: cred.getClientExtensionResults(),
    response: {
      clientDataJSON: toB64(r.clientDataJSON),
      attestationObject: toB64(r.attestationObject),
      transports: typeof r.getTransports === 'function' ? r.getTransports() : undefined,
    },
  };
}

/** The user closed or cancelled the passkey sheet: not an error worth showing. */
export const dismissed = (err: unknown) =>
  err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError');
