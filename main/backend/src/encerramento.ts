// On SIGTERM ready answers 503 and the app keeps serving this long while Kubernetes stops routing to it (KAN-74).
export const ESPERA_ENCERRAMENTO_MS = 5_000;
