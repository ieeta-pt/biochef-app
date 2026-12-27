// aioli ships no types. Its constructor returns a promise of the worker it starts.
declare module '@biowasm/aioli' {
  const Aioli: new (tools: unknown[], config?: Record<string, unknown>) => Promise<unknown>;
  export default Aioli;
}
