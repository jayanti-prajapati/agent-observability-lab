# Beyond RAG — Operating Production-Grade AI Agents  
**Jay Prajapat | X-Ops Dubai 2026**

I’ve followed the 21-slide PowerPoint order and included the **Engineering for Production** visual as an optional insert before the closing slide. The speech uses one familiar situation throughout — a customer asking a restaurant, **“Where’s my order?”** That gives the audience a way to understand everything from RAG to P95 without learning a new analogy on every slide.

Allow roughly **18–22 minutes**, including pauses and a short demo. Bracketed lines are stage cues.

---

## Slide 1 — Beyond RAG

“Good morning, Dubai. I’m Jay Prajapat.

Imagine you order dinner. Twenty minutes later, you open the app and ask, ‘Where’s my order?’ A second later, you get a friendly reply. ‘Good news, Jay. Your order is on the way.’

[Pause.]

It sounds reassuring. But here’s my question. **Did anyone actually check with the kitchen?**

That’s the question behind this talk. When an AI agent gives us an answer, how do we know what it actually did?

Today, we’ll follow one support request through an agent. We’ll break the agent three different ways. And we’ll see how Kubernetes, OpenTelemetry and Grafana help us figure out what happened.”

## Slide 2 — From Applications to Agents

“Let’s stay with that restaurant.

A traditional app shows me the status someone entered. An LLM application can write a friendly reply. Give it access to the restaurant handbook, and it can look up the cancellation policy before it answers. That’s a simple example of RAG.

Now suppose I ask, ‘Can you cancel my order?’ An agent might check whether cooking has started, read the policy, and then call a cancellation tool. What it does next depends on what it finds.

And if one agent handles the order while another handles the payment, somebody has to coordinate the handoff.

The important change for us as engineers is this. **Our software can now choose an action that affects somebody’s dinner, or somebody’s money.**”

## Slide 3 — The Operational Challenge

“Here are two questions that sound almost the same.

‘When do you **usually** deliver?’ The agent can look up the delivery policy. The handbook says thirty minutes. Fine.

‘When will **my** order arrive?’ The very same handbook is now the wrong place to stop. We need an order number. We need the kitchen or the delivery system to tell us what’s happening right now.

[Point to the agent loop.]

That little arrow coming back around is where things get interesting. What if the kitchen says, ‘Try again’? Does the agent ask once more? Ten times? Does it give up and guess?

A diagram makes that loop look small. For the person waiting, it can feel very long.”

## Slide 4 — HTTP 200, Business Failure

“Suppose I phone the restaurant and somebody picks up. The phone connection worked. That tells me exactly one thing. Somebody picked up.

An HTTP 200 is a little like that. In our lab, the tool successfully sends back a response. Inside that response are the words ‘try again.’ The request completed, but I still don’t know where my dinner is.

Today we’ll meet three versions of that problem. One agent keeps asking. One reads so much material that a simple answer becomes expensive. And one gives a confident answer after finding nothing useful.

These are incidents we can reproduce in the lab. Let me show you the setup.”

## Slide 5 — Agent Observability Lab

[Show the application screenshot. Give the audience a moment to look.]

“This is our Agent Observability Lab. Think of it as a practice kitchen. I can put in an order, deliberately cause a problem, and watch how the team responds.

On the screen, I can ask a question and read the agent’s answer. As an engineer, I can also look underneath. Did it search for a policy? Did it call the order tool? What came back?

For the live demo, I’ll use a scripted model so we can repeat the same incident. Later, I’ll show you a captured run with a real model. That distinction matters because a real model can react differently to the same problem.”

## Slide 6 — Under the Hood

[Trace the request path with your hand first. Then point to the telemetry path.]

“Follow one request with me. The user asks a question. The support agent can search Qdrant for relevant documents, call the model, or ask the order service for live information. That’s the path that does the work.

There’s a second path. While the work happens, those services record what they did. That information goes through the OpenTelemetry Collector and on to systems that store metrics, traces and logs. We can explore them in Grafana.

Think of a restaurant order ticket. The dinner moves from kitchen to counter to courier. The ticket records those handoffs. If dinner goes missing, that record tells us where to start looking.”

## Slide 7 — Kubernetes

“Kubernetes plays a role a little like the shift manager.

Say we want three copies of the agent running. One stops. Kubernetes works to bring the count back to three. If demand grows and we’ve configured scaling, we can bring more copies online.

That’s valuable. But imagine three people at the counter, all reading the wrong delivery policy. Adding a fourth person gives us more capacity to give the same wrong answer.

So Kubernetes answers one operational question very well. **Do we have healthy workers available?** We still need a way to see what those workers actually do.”

## Slide 8 — OpenTelemetry

“Imagine every station in the restaurant writes down a different order number. The counter calls it 42. The kitchen calls it 19. The driver calls it 7. Good luck investigating a missing dinner.

OpenTelemetry lets our services carry a shared trace ID and record the work consistently.

We get three useful views. **Metrics** tell me how often orders are late. **Traces** let me follow one late order through the kitchen. **Logs** can tell me what a particular station reported, like ‘order lookup timed out.’

When the order tool runs in another service, carrying that same trace context across the call is what lets me follow the handoff.”

## Slide 9 — Grafana

“Now imagine I’m managing the evening shift. I see a board showing how many orders are coming in, how long they take, and how often something goes wrong. That’s the role Grafana plays here.

In our lab, Prometheus holds metrics, Tempo holds traces, and Loki holds logs. Grafana lets us explore those different views together.

My usual starting question is simple. **When did the experience change?** Once I find that time on the chart, I can pick a request from that period and look at the steps behind it.”

## Slide 10 — How Kubernetes Runs This Lab

“Here are two design choices worth taking home.

First, the order tool runs separately. Think of the counter and the cash register. Taking a customer’s question shouldn’t automatically give someone access to every operation in the restaurant. We can limit which services may connect to the tool.

Second, think about a busy shift. If twenty customers are waiting while the agent waits for a model, CPU usage may look quiet. The queue of unfinished requests tells a different story. Our lab includes an option to scale on that work in progress.

**Count what people are waiting for.** That’s often a better starting point for scaling.”

## Slide 11 — The Stuck Agent

[Point to **1.9s → 26s**. Let the audience read it.]

“Here’s our first incident. The agent asks the order tool for an update. The tool replies, ‘Try again.’ The agent takes that literally and asks again.

Picture a waiter walking back to the kitchen every time the chef says, ‘Come back later.’ Both people are busy. The customer is still waiting.

In this lab scenario, P95 run time went from about two seconds to twenty-six. The HTTP error rate stayed at zero.

We changed the tool to return a structured failure and explicitly say this operation should stop retrying. The agent can now tell the customer something honest. ‘I couldn’t verify your order status.’ That’s a much better outcome than twenty-six seconds of activity followed by a guess.”

## Slide 12 — Anatomy of an Agent Trace

[Point to each row as you say it.]

“Let’s read this trace like an order ticket.

The top row is the whole request. Under it, the agent retrieves information. Then it calls the model. Then it calls a tool. Inside that tool call, we can see the actual HTTP request to the order service. Finally, the model writes the reply.

Each timed piece of work is called a **span**. The whole connected story is the **trace**.

When I investigate, I ask one question first. **Where did the evidence stop matching the answer?** If the tool says ‘try again’ and the final message says ‘your order has shipped,’ I know exactly which handoff to investigate.”

## Slide 13 — The 4 + 2 Golden Signals

“Imagine the restaurant owner asks me how the evening went.

How many customers came in? That’s **traffic**. How long did they wait? **Latency**. How many orders failed? **Errors**. How close was the kitchen to capacity? **Saturation**.

For an agent, I want two more numbers. How much did each completed request **cost**? And did the customer get the **correct outcome**?

That last one takes some care. Empty search results and negative feedback are clues. To check whether ‘your order has shipped’ was correct, I’d compare it with the actual order record.

We can serve a wrong answer very quickly. We need a measurement that notices.”

## Slide 14 — Inside a Real Agent Execution

“This is a captured run with a real model. Before you read the final answer, look at the tool response.

[Pause and point.]

The tool returned a retry message. In this particular run, the model didn’t keep retrying. It went on to report an order status anyway.

The run took about twenty-four seconds. We can count two model calls, one tool call and 1,597 tokens. But the most important detail on this screen is much smaller. **The tool never supplied the status that the customer was given.**

Think back to our opening question. Did anyone check with the kitchen? Someone asked. Nobody got an answer. That difference is the whole incident.”

## Slide 15 — Finding Incidents in Grafana

[Point first to **0.0% HTTP errors**, then to **36% empty retrieval**.]

“If I only showed you the first number, how would you describe the system?”

[Give the audience a beat.]

“Now look at the second number. In this dashboard window, thirty-six percent of retrievals came back empty. The search service kept answering, but quite often it handed the agent a blank page.

From here I’d open one of those requests. What did the user ask? Which index did we search? Did the agent acknowledge the missing information or answer anyway?

The dashboard helps me choose where to look. The individual request helps me work out what happened.”

## Slide 16 — Understanding P95

[Slow down here. Let the audience picture the queue.]

“Imagine one hundred customers standing in a line. We arrange them by how long they waited. Fastest customer at the front. Slowest at the back.

Ninety customers waited one second. Five waited twelve seconds. The last five waited fifteen seconds.

Now walk along the line to customer ninety-five. How long did that person wait? **Twelve seconds.** That’s P95 for this example. Ninety-five of the hundred customers finished in twelve seconds or less.

The average is only 2.25 seconds. That number is correct, but imagine quoting it to somebody who just waited fifteen.

So when our dashboard went from 1.9 to 26 seconds at P95, the slower end of the customer experience had changed dramatically. That’s why I watch the tail.”

## Slide 17 — The Expensive Agent

“Imagine asking a waiter one question. ‘Does this dish contain peanuts?’ In the first version, the waiter checks a few relevant recipe cards. In the next version, we give the waiter a much longer instruction sheet and forty recipe cards to read.

That’s close to what changed in our lab. We updated the prompt and increased the retrieval count from five to forty. Input tokens per model call went from roughly 830 to 4,800. The **estimated cost per run rose four and a half times**.

Now I have a release question. Did all that extra reading actually improve the answers? I’d run the same evaluation questions against both versions and compare quality alongside cost.”

## Slide 18 — Wrong but Green

“Imagine the menu lists dishes by name, but the kitchen shelves are organised by a different numbering system. Everyone is at work. Every shelf is available. You still can’t find the right recipe.

Our third lab incident is similar. The new search index used a different embedding model. In simple terms, the question and the stored documents were being placed on different maps. The search service could run, but it often couldn’t find useful context.

In this incident, roughly eighty percent of retrievals were empty. We saw zero span errors, while negative feedback reached about thirty percent.

The first check I’d add is small. Ask a question whose answer we know is in the index. Can the system still find that document after a release?”

## Slide 19 — Traces Become Tests

“My favourite part of an incident is when we turn it into a test.

Take the order-status example. We already have almost everything we need. We have the customer’s question. We have the tool’s exact response. And we know which claim the agent had no grounds to make.

So our test becomes simple. **When the order tool can’t verify the status, the agent must say it couldn’t verify the status.** We can also check how many times it called the tool.

That’s like adding one line to the restaurant’s training after a missed delivery. ‘Before telling a customer their dinner has left, check the dispatch record.’

Now the next prompt or model release can be tested against a real mistake.”

## Slide 20 — Live Demo

“Let’s put that into practice. Watch two things with me. **How many times does the agent call the order tool? And what does it tell the customer?**”

[Run the normal case.]

“Here’s our baseline. I’ll open the tool response first. Now we can compare it with the final answer.”

[Enable the stuck-agent fault and repeat the same request.]

“Same customer. Same question. Look at the repeated lookup. The agent is spending time, but it isn’t learning anything new.”

[Apply the fix and rerun.]

“Watch the tool-call count now. One lookup, a clear failure, and the agent stops. The order service is still unavailable. What we fixed is how the agent behaves when that happens.”

[If time permits, toggle the cost or index fault, show the relevant panel, then reset. If telemetry takes a moment to appear, use the captured trace on slide 14.]

### If you show the Engineering for Production visual

“If this were my production service, I’d put a check at each layer. Kubernetes keeps the workers available. Tool permissions limit the actions they can take. Retry limits protect the customer’s time. Traces let us investigate a bad run. Evaluations help us catch that same mistake before the next release.

Think of an actual restaurant. A backup chef, a locked till and an allergy check each solve a different problem. An agent needs that same kind of layered thinking.”

## Slide 21 — Beyond Building Agents

“Let’s go back to the customer who asked, ‘Where’s my order?’

By now, we know how to answer the engineer’s version of that question. Was the agent running? **Kubernetes** helps keep it available. What happened between the question and the reply? **OpenTelemetry** gives us the trail. Is this one unlucky customer, or has something changed for everyone? **Grafana** helps us investigate.

And did the customer get the truth? For that, we compare the answer with the evidence and turn what we learn into a test.

[Pause.]

The next time you see a beautiful agent demo, try one extra question. **‘Can you show me the run behind that answer?’**

I’m Jay Prajapat. Thank you, Dubai.”