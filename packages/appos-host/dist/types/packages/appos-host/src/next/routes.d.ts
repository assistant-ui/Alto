export type Params = Record<string, string | string[]>;
export declare function compile(pathname: string): (path: string) => Params | undefined;
