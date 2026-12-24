/**
 * Sends email through Brevo's HTTP API. Not SMTP, because Render's free plan
 * blocks the SMTP ports.
 */
export type Mailer = (to: string, subject: string, text: string) => Promise<void>;

export function brevoMailer(apiKey: string, from: string): Mailer {
  return async (to, subject, text) => {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        sender: { name: "Twiggy Genie", email: from },
        to: [{ email: to }],
        subject,
        textContent: text,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    // The body can echo the address, so only the status is reported.
    if (!response.ok) throw new Error(`Brevo answered ${response.status}`);
  };
}
