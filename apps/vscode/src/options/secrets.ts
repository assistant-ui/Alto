// The workbench's secrets, kept in the app origin's IndexedDB (../store.ts), which extensions, on the companion origin
// (extension-host.ts), can't read.
import type { OptionModule } from "../options";
import { deleteSecret, getSecret, secretKeys, setSecret } from "../store";

type SecretOptions = {
  secretStorageProvider: {
    type: "persisted";
    get(key: string): Promise<string | undefined>;
    set(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
    keys(): Promise<string[]>;
  };
};

export default (({ db }): SecretOptions => ({
  secretStorageProvider: {
    type: "persisted",
    get: (key) => getSecret(db, key),
    set: (key, value) => setSecret(db, key, value),
    delete: (key) => deleteSecret(db, key),
    keys: () => secretKeys(db),
  },
})) satisfies OptionModule;
