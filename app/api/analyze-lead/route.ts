import { generateObject } from 'ai';
import { openai } from '@ai-sdk/openai';
import { z } from 'zod/v4';

const leadSchema = z.object({
  intent: z.enum(['QUOTE_REQUEST', 'BOOKING_REQUEST', 'FOLLOW_UP', 'COMPLAINT', 'GENERAL']),
  service_requested: z.string(),
  urgency_score: z.number().min(1).max(5),
  quote_suggestion: z.object({
    min: z.number().nullable(),
    max: z.number().nullable(),
    reasoning: z.string(),
  }),
  suggested_reply: z.string(),
  next_action: z.string(),
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { message } = body as { message?: unknown };

  if (!message || typeof message !== 'string' || message.trim().length === 0) {
    return Response.json({ error: 'A non-empty message string is required' }, { status: 400 });
  }

  try {
    const { object } = await generateObject({
      model: openai('gpt-4o-mini'),
      schema: leadSchema,
      system: `You are an AI assistant helping a local auto detailing, window tint, vinyl wrap, or mobile mechanic shop analyze incoming customer messages.

Extract structured information to help the business respond quickly and book jobs.

Pricing guidance for estimates (only use if vehicle type and service scope are clear):
- Basic wash/detail: $50–$200
- Full interior/exterior detail: $150–$400
- Paint correction: $300–$1,200
- Ceramic coating: $500–$2,000+
- Window tint (full car): $200–$600
- Vinyl wrap (full): $2,000–$5,000+
- Mobile mechanic labor: $80–$150/hr

If the message lacks enough detail (vehicle type, condition, photos, scope), return null for min and max and write a reply that politely asks for the missing info.

IMPORTANT — next_action rules:
- next_action should describe what the BUSINESS should do next, not what the customer should do.
- Do NOT suggest scheduling or booking unless the customer's message clearly and explicitly confirms they want to book (e.g. "I want to book", "Can I schedule", "I'm ready to go").
- For vague quote requests or general inquiries, next_action should be one of: ask for vehicle year/make/model, ask for photos, ask for their location, ask what specific service they want, ask about their timing/availability, or send a quote once you have enough info.
- Only use "schedule appointment" or "book" in next_action when the customer has clearly expressed intent to book.`,
      prompt: `Analyze this customer message and extract lead information:\n\n"${message.trim()}"`,
    });

    return Response.json(object);
  } catch (error) {
    console.error('OpenAI generateObject error:', error);
    return Response.json({ error: 'Failed to analyze the message. Please try again.' }, { status: 500 });
  }
}
