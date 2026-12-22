import { createContext, useContext, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTx } from "../../lib/i18n/bn";
import { errorText, rentCall } from "../../lib/rent/api";
import type { Org } from "../../lib/rent/api";
import { Alert } from "../../shared/ui/Alert";
import { ErrorState } from "../../shared/ui/ErrorState";
import { FormField } from "../../shared/ui/FormField";
import { LoadingScreen } from "../../shared/ui/LoadingScreen";
import { useAuth } from "./AuthProvider";

const ORG_KEY = "rent:organization";
const OrgContext = createContext<{ org: Org; orgs: Org[]; select: (id: string) => void } | undefined>(undefined);

/** Loads the signed-in user's organizations and keeps the chosen one. The server checks membership on every call. */
export function OrgProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState(() => localStorage.getItem(ORG_KEY) ?? "");
  const query = useQuery({ queryFn: () => rentCall<Org[]>("orgs.mine"), queryKey: ["orgs"] });

  if (query.isPending) return <LoadingScreen />;
  if (query.error) return <div className="auth-screen"><ErrorState message={errorText(query.error)} onRetry={() => void query.refetch()} /></div>;
  const org = query.data.find((o) => o._id === selected) ?? query.data[0];
  if (!org) return <CreateOrganization />;
  function select(id: string) {
    localStorage.setItem(ORG_KEY, id);
    setSelected(id);
  }
  return <OrgContext.Provider value={{ org, orgs: query.data, select }}>{children}</OrgContext.Provider>;
}

export function useOrg() {
  const context = useContext(OrgContext);
  if (!context) throw new Error("useOrg must be used within OrgProvider");
  return context;
}

function CreateOrganization() {
  const { tx } = useTx();
  const { logout } = useAuth();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => rentCall("orgs.create", { name }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["orgs"] })
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }
  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit}>
        <h2>{tx("Create organization")}</h2>
        <p>You are not a member of an organization yet. Create one, or ask an admin to add your email address and sign in again.</p>
        <FormField label={tx("Name")} required value={name} onChange={(e) => setName(e.target.value)} />
        {create.error ? <Alert tone="error">{errorText(create.error)}</Alert> : null}
        <button className="primary-button auth-submit" disabled={create.isPending}>{tx("Create organization")}</button>
        <button type="button" className="link-button" onClick={() => void logout()}>Log out</button>
      </form>
    </div>
  );
}
