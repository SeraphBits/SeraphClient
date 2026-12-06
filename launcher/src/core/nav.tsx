import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

type Params = Record<string, string>;
interface Nav { page: string; params: Params; go: (page: string, params?: Params) => void }

const NavContext = createContext<Nav>({ page: "home", params: {}, go: () => {} });
export const useNav = () => useContext(NavContext);

export function NavProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ page: string; params: Params }>({ page: "home", params: {} });
  const go = useCallback((page: string, params: Params = {}) => setState({ page, params }), []);
  return <NavContext.Provider value={{ ...state, go }}>{children}</NavContext.Provider>;
}
