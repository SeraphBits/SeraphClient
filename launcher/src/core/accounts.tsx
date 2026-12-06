import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, errorMessage, type Account, type AccountList } from "./api";

interface Ctx {
  accounts: Account[];
  active: Account | null;
  busy: boolean;       // a Microsoft sign-in is in progress
  error: string | null;
  login: () => Promise<void>;
  cancelLogin: () => void;
  setActive: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

const AccountsContext = createContext<Ctx>({
  accounts: [], active: null, busy: false, error: null,
  login: async () => {}, cancelLogin: () => {}, setActive: async () => {}, remove: async () => {},
});
export const useAccounts = () => useContext(AccountsContext);

export function AccountsProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<AccountList>({ accounts: [], activeId: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listAccounts().then(setList).catch((e) => setError(errorMessage(e)));
    // Quietly refresh the active account so its name and current skin stay up to date.
    api.refreshActiveAccount().then(setList).catch(() => {});
  }, []);

  const login = useCallback(async () => {
    setBusy(true); setError(null);
    try { setList(await api.beginLogin()); }
    catch (e) {
      const msg = errorMessage(e);
      if (msg !== "Sign-in cancelled.") setError(msg);
    } finally { setBusy(false); }
  }, []);

  const cancelLogin = useCallback(() => { api.cancelLogin().catch(() => {}); }, []);

  const setActive = useCallback(async (id: string) => {
    try { setList(await api.setActiveAccount(id)); setError(null); } catch (e) { setError(errorMessage(e)); }
  }, []);

  const remove = useCallback(async (id: string) => {
    try { setList(await api.removeAccount(id)); setError(null); } catch (e) { setError(errorMessage(e)); }
  }, []);

  const active = list.accounts.find((a) => a.id === list.activeId) ?? null;
  return (
    <AccountsContext.Provider value={{ accounts: list.accounts, active, busy, error, login, cancelLogin, setActive, remove }}>
      {children}
    </AccountsContext.Provider>
  );
}
