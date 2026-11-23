import { getMessages } from "@/messages";

// Replaces the framework's default 404, whose inline <style> has no CSP nonce and is
// blocked in production (DIRECTRICES 14.7).
export default function NotFound() {
  const messages = getMessages();

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">{messages.notFound.title}</h1>
      <p>{messages.notFound.text}</p>
    </main>
  );
}
