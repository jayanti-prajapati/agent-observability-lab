# Beyond RAG — Operating Production-Grade AI Agents

**Jay Prajapat · X-Ops Dubai 2026**

Complete speaker script in the order of your **20-slide deck**. The same restaurant-order story runs throughout the talk. *Read the spoken text aloud and use the italicized lines as stage cues.*

---

## Slide 1 — Beyond RAG

Good morning, Dubai. I’m Jay Prajapat.

Imagine you order dinner. Twenty minutes later, you open the app and ask, “Where’s my order?” The app replies, “Good news, Jay. Your order is on the way.”

*Pause.*

That sounds reassuring. But did anyone actually check with the kitchen?

That’s the question behind this talk. When an AI agent gives us an answer, how do we know what it actually did?

Today, I’ll show you how we can follow an agent’s work using Kubernetes, OpenTelemetry and Grafana. And we’ll see what happens when a system looks healthy but the customer still gets the wrong answer.

## Slide 2 — What We’ll Cover

Let’s follow that one customer question through the talk. **“Where’s my order?”**

First, we’ll see how a simple application might answer it and how an agent might go and check. Then we’ll open up a working support agent and follow what happens behind the scenes.

After that, we’ll break it three ways. One agent keeps trying the same thing. One spends too much on a simple request. And one gives the wrong answer while the dashboard looks healthy.

We’ll finish by turning one of those failures into a test we can run before the next release.

## Slide 3 — The Observability Stack for AI Agents

Imagine you’re managing a restaurant during the dinner rush.

First, you need enough people on shift. That’s **Kubernetes**. It keeps copies of our agent service running and can add capacity when demand grows.

Second, you need a record of what happened to each order. The kitchen received it at seven. It was packed at seven-ten. The driver collected it at seven-fifteen. That’s what **OpenTelemetry** helps our software record.

Third, you need somewhere to see how the evening is going. Are orders taking longer than usual? When did that start? Can I open one order and see where it got stuck? That’s where **Grafana** comes in.

*Point to the three tools.*

We’ll use all three to follow a request from the moment the customer asks to the moment the agent replies.

## Slide 4 — From Applications to Agents

Let’s stay with the restaurant.

A traditional app shows whatever order status is stored in the system. An LLM application can turn that status into a friendly message. With **RAG**, or retrieval-augmented generation, it can also look up relevant information, such as the restaurant’s cancellation policy, before writing the reply.

Now suppose I ask, “Can you cancel my dinner?” An agent might check whether the kitchen has started cooking, read the policy, and call a cancellation tool if the order qualifies. What it does next depends on what it finds.

In a multi-agent system, one agent might handle the order while another handles the payment. Now the handoff matters, too. If the order is cancelled, somebody still has to confirm what happened to the money.

## Slide 5 — The Operational Challenge

In traditional software, we often know the steps in advance. Receive the request, look up the order, show the result.

With an agent, the route can change. One request needs a lookup. Another needs an approval. A third hits a timeout, and the agent has to decide whether to try again or stop.

Think of two waiters taking the same question. One checks the dispatch screen. The other asks the kitchen, then calls the courier. Both are trying to help. They take different routes, and those routes take different amounts of time.

*Point to the branching paths.*

That’s what we have to operate. We need to see which path the agent took, how much work it did, and what happened at each step.

## Slide 6 — HTTP 200. Everything Is Broken.

Suppose I phone the restaurant and ask, “Has my dinner left?”

Someone picks up and says, “I can’t check that right now.” The phone call worked. My question is still unanswered.

An HTTP 200 can be like that. In our example, the tool successfully sends back a response. Inside that response is a message saying “try again.” If we only count HTTP errors, this call looks fine.

*Point from technical success to business outcome.*

For the customer, success is getting a verified order status or an honest explanation that we couldn’t check it. So we have to measure what happened to the request all the way through to the customer’s outcome.

## Slide 7 — Agent Observability Lab

*Show the application screenshot and give the audience a moment to look.*

This is our Agent Observability Lab. Think of it as a practice kitchen. We can send in the same order, deliberately change what happens behind the counter, and see how the agent responds.

I can ask a support question and see the final answer. I can also look underneath. Did the agent search for information? Did it call a tool? How long did each step take? What came back?

For the demo, I’ll use a scripted model so we can repeat the same scenario. **Watch two things as we go. How many times does the agent call the tool, and what does it tell the customer?**

*If you’re running the live demo here, show one normal request. Save the retry failure for slide 15.*

## Slide 8 — Under the Hood

*Follow the layers on the slide from top to bottom.*

The user asks a question in the app. The agent can search for relevant information, call a language model, and use a tool to look up live order details.

While that work happens, the system records the steps so we can inspect them later. The platform underneath keeps the services running.

Think of an order ticket. The meal moves from the kitchen to the counter to the courier. The ticket records those handoffs. If my dinner goes missing, that record tells me where to start looking.

On this slide, the agent and its tools handle the order. The observability layer gives us the record of what happened.

## Slide 9 — Kubernetes

Kubernetes is like a shift manager who makes sure the kitchen has enough workers available.

Say we want three copies of the agent service running. If one stops, Kubernetes works to bring us back to three. If demand grows and we’ve configured scaling, we can bring more copies online.

There’s one detail I like to watch with agents. A worker can spend a lot of time waiting for a model or a tool. CPU usage might look quiet while customers are piling up. **How many requests are still in progress?** That can tell us more about the queue people are actually experiencing.

## Slide 10 — OpenTelemetry

Imagine the counter calls my order number 42, the kitchen calls it 19, and the driver calls it 7. If the dinner goes missing, good luck putting those records together.

OpenTelemetry helps our services carry the same trace ID as the request moves between them. It also gives us a consistent way to record what each service did.

**Metrics** tell me how often orders are late. **Traces** let me follow one late order through the system. **Logs** give me details that a service recorded along the way, like a timeout message.

The Collector gathers that telemetry and sends it to the systems we’ll query. Now we can follow one request even when the work takes place across several services.

## Slide 11 — Anatomy of an Agent Trace

*Point to the full run, then follow the individual bars.*

Let’s read this trace like an order ticket. The top bar is the whole request. Under it, we can see the individual steps. The agent calls the model, searches for information, looks up the order, and generates the response.

Each timed step is a **span**. All the connected spans together make up the **trace**. The position of a bar tells us when a step started. Its length tells us how long it took.

When I open a trace, I start with two questions. **Where did the time go? And what did the agent actually learn before it answered?**

If a tool says “try again” and the agent says “your order has shipped,” that’s the handoff I want to investigate.

## Slide 12 — The 4 + 2 Golden Signals

Imagine the restaurant owner asks how the evening went.

How many orders came in? That’s **traffic**. How long did people wait? **Latency**. How many orders failed? **Errors**. How close were we to capacity? **Saturation**.

For agents, I add two more. What did each request **cost**? And did the customer get the **correct outcome**?

Correctness is the one I’d check against the real order record. Bad feedback and empty search results can help me find cases worth investigating. If the agent says “your order has shipped,” the dispatch record is what tells me whether that’s true.

## Slide 13 — Grafana

*Point to a trend on the dashboard, then to the area you’d inspect next.*

Think of Grafana as the screen you look at during the evening shift. It shows what’s happening across many orders at once.

If I see that requests suddenly started taking longer, I can ask when that began. Was it around a release? Were errors rising too? Did one tool start taking longer?

Then I can open a trace from that period and follow one request step by step. Maybe the model was slow. Maybe the order tool was called five times.

I start with **“When did the experience change?”** and use the trace to answer **“What happened to this request?”**

## Slide 14 — Understanding P95

*Point to the average first, then to P95.*

Imagine a hundred customers. Line them up by how long they waited, from quickest to slowest. Now walk to customer number ninety-five. The wait at roughly that point is what P95 describes.

On this slide, the average is **420 milliseconds**. P95 is **1,320 milliseconds**, or about **1.3 seconds**. Around ninety-five percent of requests finished within that time. The slowest five percent took longer.

Both numbers tell me something. The average gives me a summary across requests. P95 brings the slower end of the customer experience into view. If customers tell me the agent feels slow some of the time, I want to see that end of the chart.

## Slide 15 — The Stuck Agent

Picture a cashier submitting a refund. The screen says “timed out,” so the cashier presses the button again. Now imagine an agent making that same choice repeatedly.

*Point to the loop, then to the latency chart.*

In our lab scenario, P95 went from **1.9 seconds to 26 seconds**. The agent spent that time repeating a step without getting a useful result.

For a refund, there’s another question. **Did the first attempt already go through?** A timeout leaves that open. The right next step may be to check the transaction status before trying again.

*If you’re running the demo, trigger the retry fault, then show the run after applying the fix.*

Here’s what I want after the fix. The agent knows when to stop, and it tells the customer exactly what it could verify.

## Slide 16 — The Expensive Agent

Imagine a customer asks a simple question. The waiter checks one sheet, then another, then goes back to check again. The customer sees one answer. The restaurant pays for all the work behind it.

An agent can do the same thing with a longer prompt, more documents, extra tool calls or retries. Each step can make the run more expensive.

*Point to the two bars.*

This example shows an estimated **4.5 times higher cost per run**. So before shipping that change, I’d run the same questions against both versions. **Did customers get better answers often enough to justify the extra cost?** That’s the decision I want the data to help me make.

## Slide 17 — Wrong but Green

Imagine the cashier replies immediately, the payment system is online, and the receipt prints without a problem. Then you read the receipt and see the wrong refund amount.

*Point to the system-health side, then to the customer’s answer.*

That’s what this slide shows. The infrastructure looks healthy, while the customer gets the wrong answer.

To catch that, I’d compare the amount in the agent’s message with the transaction record. In a retrieval workflow, I’d check whether the agent found the source it needed and whether its answer was supported by that source.

When I see a green dashboard, I still want to know **which part of the customer’s experience we actually measured.**

## Slide 18 — Traces Become Tests

After an incident, I want to take one bad run and make it repeatable.

For the refund example, the trace gives us the customer’s request, what the tool returned, and what the agent said. That’s enough to write two checks. Did the agent report the amount recorded by the payment system? And if it retried, did the customer receive just one refund?

Think of it as adding a real mistake to the next shift’s training. You give the team the same situation and see how they handle it.

Now every time we change the prompt, the model or the tool, we can run those checks again and catch that mistake before it reaches another customer.

## Slide 19 — Engineering for Production

Imagine we’re opening the restaurant to real customers. I want enough people on shift. I want the till to require approval for certain refunds. I want the waiter to know when to stop asking the kitchen and give the customer an honest update. And if an order goes wrong, I want a record we can learn from.

*Point through the layers on the slide.*

Those are separate jobs in our software, too. **Kubernetes** keeps the service available. **Permissions and approvals** control which actions the agent can take. **Timeouts and retry limits** keep requests from running endlessly. **Traces** help us see what happened. **Evaluations** help us check how the next version behaves.

That’s when I’m comfortable putting an agent in front of customers. I can explain what it’s allowed to do, how it handles a failure, and how we’ll find out if a release makes things worse.

## Slide 20 — Beyond Building Agents

Let’s go back to that first question. **“Where’s my order?”**

The customer wants a status they can trust. As the engineer, I want to know that the service was available, that the agent checked the right system, and that its answer matches what it found.

Kubernetes helps keep it running. OpenTelemetry lets us follow the request. Grafana helps us see whether one customer had a problem or whether something changed for everyone.

*Pause.*

The next time an agent gives you a really good answer, ask one more question. **“Can you show me what it did before it answered?”**

I’m Jay Prajapat. Thank you, Dubai.