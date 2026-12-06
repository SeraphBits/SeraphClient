import type { ComponentType } from "react";
import type { LucideIcon } from "lucide-react";
import type { MessageKey } from "../locales/en";

/** A launcher page. Register one to add it to the sidebar; unregister to remove it;
    register the same id again to replace it. */
export interface PageDef {
  id: string;
  label: MessageKey; // translation key
  icon: LucideIcon;
  order: number;
  component: ComponentType;
}

const pages = new Map<string, PageDef>();

export const registerPage = (page: PageDef) => { pages.set(page.id, page); };
export const unregisterPage = (id: string) => { pages.delete(id); };
export const getPages = (): PageDef[] => [...pages.values()].sort((a, b) => a.order - b.order);
export const getPage = (id: string) => pages.get(id);
