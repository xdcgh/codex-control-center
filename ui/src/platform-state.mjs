/** Missing original-owner coverage must not be interpreted as an empty live session. */
export function platformState(snapshot, platform = '') {
  const mac = /Mac/i.test(platform);
  const observationOnly = snapshot?.observationOnly === true;
  return {
    mac,
    unavailable: observationOnly || (mac && !snapshot),
    recoveryAllowed: !observationOnly && snapshot?.mode === 'execute' && snapshot?.compatibility?.verified === true,
    schedulingDisabled: mac && (!snapshot || observationOnly || snapshot.mode !== 'execute' || snapshot.compatibility?.verified !== true),
  };
}
