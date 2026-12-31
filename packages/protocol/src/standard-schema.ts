/** What zod, Valibot, ArkType and others share: https://standardschema.dev. */
export interface Schema<In = any, Out = any> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    validate(value: unknown): Checked<Out> | Promise<Checked<Out>>;
    readonly types?: { readonly input: In; readonly output: Out } | undefined;
  };
}
export type Checked<Out> = { readonly value: Out; readonly issues?: undefined } | { readonly issues: readonly Issue[] };
export interface Issue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}
export type Before<S> = S extends Schema<infer In> ? In : void;
export type After<S> = S extends Schema<any, infer Out> ? Out : undefined;
