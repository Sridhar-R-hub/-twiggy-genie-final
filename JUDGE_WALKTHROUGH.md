# Judge walkthrough

1. Open the real deployed site, show the six-city catalog and a populated
   vegetarian/Jain profile. All food orders are simulated.
2. Demonstrate a valid tool search through MCP Inspector or the official SDK
   smoke script and show the live cart, signed-in user identity and trace.
3. Explain server-issued preview: bound to authenticated user, cart version,
   quote integrity, expiry and one-time use; strict transaction and replay
   checks; additional approval above INR 2000. The model cannot place orders.
4. Use the first official intent. The initial real Gemini trace chose a 3/5
   dish, while the strict evaluator expects at least 4/5. No catalog dish
   matches all original constraints at the city-centre location. The corrected
   deterministic solver offers exactly one flexible relaxation without
   breaking diet or allergens; the user chooses before ordering. Show the
   original fail and separate safe-no-match evidence, not a fake strict pass.
5. Ask vs act: clarify ambiguous requests; concrete preferences narrow tool
   calls, code revalidates all affected cart lines before issuing a preview.
   Model tool mutations do not count as consent. The alternate Gemini
   generateContent transport preserves complete model function-call content
   and uses the same guardrails; a verified preview finishes without an
   extra model request. Interactions returned a real 503; tell the judge
   honestly if a live provider remains unavailable.
6. Present reproducible 31 local tests, SDK smoke and 50/50 deterministic
   checks (not live agent task success). If live benchmark runs, use actual
   saved JSON results with cost and latency; 25+ live intent completion was
   not established in this patch.
7. Show tracking, group link, preference memory, voice and Hinglish if the
   live environment supports them; weather is sample context.
8. Show the public repository and actual Vercel domain once deployed.
