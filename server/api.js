// Placeholder until the AI layer lands: the game runs fully offline against this.
export function createApi() {
  return {
    status: () => ({ ai: false, provider: null, model: null, timeoutMs: 8000 }),
    mount(app) {
      app.get('/api/status', (req, res) => res.json(this.status()));
    },
  };
}
