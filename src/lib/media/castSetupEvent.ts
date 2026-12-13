/** Any "Share your screen" button opens the one setup sheet (CastSetup) through this event. */
export const CAST_SETUP_EVENT = 'aura:cast-setup'
export const openCastSetup = () => window.dispatchEvent(new CustomEvent(CAST_SETUP_EVENT))
