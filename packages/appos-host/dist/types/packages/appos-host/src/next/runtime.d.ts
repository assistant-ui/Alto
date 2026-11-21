type RouteModule = Record<string, unknown>;
/** The AI_GATEWAY_API_KEY that sends the gateway provider to appOS (cloud/ai.ts). */
export declare const APPOS_GATEWAY_KEY = "appos";
export declare function serve(table: {
    pathname: string;
    mod: RouteModule;
}[], env?: Record<string, string>): {
    /** `secrets`: the cloud's env for this app (its server secrets); none in the page. */
    fetch(request: Request, secrets?: Record<string, unknown>): Promise<Response>;
};
export {};
