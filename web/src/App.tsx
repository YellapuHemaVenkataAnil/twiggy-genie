import { useCallback, useEffect, useState } from "react";
import { api, token } from "./api";
import { AuthPage } from "./components/AuthPage";
import { CartPanel } from "./components/CartPanel";
import { Chat } from "./components/Chat";
import { InstallButton } from "./components/InstallButton";
import { OrdersPage } from "./components/OrdersPage";
import { Logo } from "./components/Logo";
import { ProfileTags } from "./components/ProfileTags";
import { ProfilePage } from "./components/ProfilePage";
import type { Cart, Profile } from "./types";

type View = "chat" | "orders" | "profile";
const PAGES: [View, string][] = [["chat", "Chat"], ["orders", "Orders"], ["profile", "Profile"]];
type Panel = "menu" | "cart" | null;

export function App() {
  const [signedIn, setSignedIn] = useState(Boolean(token.get()));
  return signedIn ? <Shell /> : <AuthPage onSignedIn={() => setSignedIn(true)} />;
}

function Shell() {
  const [profile, setProfile] = useState<Profile>();
  const [cart, setCart] = useState<Cart>();
  const [conversations, setConversations] = useState<{ conversation_id: string; title: string }[]>([]);
  const [view, setView] = useState<View>("chat");
  const [panel, setPanel] = useState<Panel>(null);
  // `key` remounts the chat when the customer switches conversation, not when a new one gets its id.
  const [chat, setChat] = useState<{ key: number; id?: string }>({ key: 0 });
  const [active, setActive] = useState<string>();

  const loadCart = useCallback(() => {
    api<Cart>("GET", "/cart").then(setCart).catch(() => {});
  }, []);
  const loadConversations = useCallback(() => {
    api<typeof conversations>("GET", "/conversations").then(setConversations).catch(() => {});
  }, []);

  useEffect(() => {
    api<Profile>("GET", "/profile").then(setProfile).catch(() => {});
    loadCart();
    loadConversations();
  }, [loadCart, loadConversations]);

  const open = (next: View) => {
    setView(next);
    setPanel(null);
  };
  const openChat = (id?: string) => {
    setChat((c) => ({ key: c.key + 1, id }));
    setActive(id);
    open("chat");
  };

  const add = async (dishId: string) => {
    const quantity = (cart?.items.find((i) => i.dish_id === dishId)?.quantity ?? 0) + 1;
    await api("PUT", "/cart/items", { dish_id: dishId, quantity });
    loadCart();
  };

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-3 border-b border-stone-200 bg-white px-4 py-2">
        <button className="btn-quiet md:hidden" onClick={() => setPanel(panel === "menu" ? null : "menu")}>Menu</button>
        <h1 className="flex shrink-0 items-center gap-2 font-bold"><Logo /> Twiggy Genie</h1>
        {profile && <div className="hidden min-w-0 sm:block"><ProfileTags profile={profile} /></div>}
        <InstallButton />
        <button className="btn-quiet lg:hidden" onClick={() => setPanel(panel === "cart" ? null : "cart")}>
          Cart{cart?.items.length ? ` · ₹${cart.total}` : ""}
        </button>
      </header>
      {profile && (
        <div className="border-b border-stone-200 bg-white px-4 py-1.5 sm:hidden"><ProfileTags profile={profile} /></div>
      )}

      <div className="relative flex min-h-0 flex-1">
        <nav className={`${panel === "menu" ? "absolute inset-y-0 left-0 z-10 flex shadow-xl" : "hidden"} w-60 flex-col gap-1 border-r border-stone-200 bg-white p-3 md:static md:flex md:shadow-none`}>
          <button className="btn" onClick={() => openChat()}>New chat</button>
          <div className="my-2 flex-1 overflow-y-auto">
            {conversations.map((c) => (
              <button
                key={c.conversation_id}
                className={`block w-full truncate rounded-lg px-2 py-1.5 text-left text-sm hover:bg-stone-100 ${c.conversation_id === active ? "bg-stone-100 font-semibold" : ""}`}
                onClick={() => openChat(c.conversation_id)}
              >
                {c.title}
              </button>
            ))}
          </div>
          {PAGES.map(([page, label]) => (
            <button
              key={page}
              className={view === page ? "btn-current" : "btn-quiet"}
              aria-current={view === page ? "page" : undefined}
              onClick={() => open(page)}
            >
              {label}
            </button>
          ))}
          <button
            className="btn-quiet"
            onClick={() => {
              token.clear();
              location.reload();
            }}
          >
            Log out
          </button>
        </nav>

        <main className="min-w-0 flex-1">
          {/* Hidden rather than removed, so a reply in progress is not lost. */}
          <div className={view === "chat" ? "h-full" : "hidden"}>
            <Chat
              key={chat.key}
              conversationId={chat.id}
              onConversation={(id) => {
                setActive(id);
                loadConversations();
              }}
              onCartChange={loadCart}
              onAdd={add}
            />
          </div>
          {view === "orders" && <OrdersPage />}
          {view === "profile" && profile && (
            <ProfilePage profile={profile} onSaved={(p) => { setProfile(p); loadCart(); }} />
          )}
        </main>

        <aside className={`${panel === "cart" ? "absolute inset-y-0 right-0 z-10 block shadow-xl" : "hidden"} w-80 max-w-full overflow-y-auto border-l border-stone-200 bg-stone-50 lg:static lg:block lg:shadow-none`}>
          <CartPanel cart={cart} onChange={loadCart} onOrdered={() => open("orders")} />
        </aside>
      </div>
    </div>
  );
}
