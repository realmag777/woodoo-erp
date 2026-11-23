import { getMessages } from "@/messages";

export default function Home() {
  const messages = getMessages();

  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <h1 className="text-3xl font-semibold tracking-tight">{messages.home.title}</h1>
    </main>
  );
}
