Live Demo

“Let’s put that into practice. Watch two things with me. How many times does the agent call the order tool? And what does it tell the customer?”

[Run the normal case.]

“Here’s our baseline. I’ll open the tool response first. Now we can compare it with the final answer.”

[Enable the stuck-agent fault and repeat the same request.]

“Same customer. Same question. Look at the repeated lookup. The agent is spending time, but it isn’t learning anything new.”

[Apply the fix and rerun.]

“Watch the tool-call count now. One lookup, a clear failure, and the agent stops. The order service is still unavailable. What we fixed is how the agent behaves when that happens.”

[If time permits, toggle the cost or index fault, show the relevant panel, then reset. If telemetry takes a moment to appear, use the captured trace on slide 14.]
If you show the Engineering for Production visual
“If this were my production service, I’d put a check at each layer. Kubernetes keeps the workers available. Tool permissions limit the actions they can take. Retry limits protect the customer’s time. Traces let us investigate a bad run. Evaluations help us catch that same mistake before the next release.

Think of an actual restaurant. A backup chef, a locked till and an allergy check each solve a different problem. An agent needs that same kind of layered thinking.”