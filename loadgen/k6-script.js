// k6 traffic for the agent: same behaviour as src/scripts/load.ts.
//   docker compose --profile load run --rm k6
//   k6 run -e AGENT_URL=http://localhost:8080 loadgen/k6-script.js
import http from 'k6/http';
import { check, sleep } from 'k6';

const AGENT_URL = __ENV.AGENT_URL || 'http://localhost:8080';

export const options = {
  scenarios: {
    support_traffic: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RPS || 2),
      timeUnit: '1s',
      duration: __ENV.DURATION || '10m',
      preAllocatedVUs: 10,
      maxVUs: 50,
    },
  },
};

const QUESTIONS = [
  'Can I get a refund 20 days after delivery?',
  'What is your refund policy?',
  'How long does standard shipping take?',
  'Do you ship to the United Arab Emirates and who pays customs duties?',
  'How do I return an item?',
  'My blender arrived damaged, what should I do?',
  'Can I cancel my order after it was packed?',
  'Which payment methods do you accept? Is cash on delivery available in the UAE?',
  'Do gift cards expire?',
  'Does the warranty cover water damage on electronics?',
  'Do you price match flash sales?',
  'Where is my order #1042?',
  'What is the status of order 2077?',
  'Has order number 3141 shipped yet?',
];

const params = { headers: { 'Content-Type': 'application/json' }, timeout: '60s' };

export default function () {
  const question = QUESTIONS[Math.floor(Math.random() * QUESTIONS.length)];
  const res = http.post(
    `${AGENT_URL}/ask`,
    JSON.stringify({ question, conversation_id: `conv-${Math.floor(Math.random() * 500)}` }),
    params,
  );
  check(res, { 'status is 200': (r) => r.status === 200 });
  if (res.status !== 200) return;

  // Simulated users: mostly unhappy when the answer was not grounded
  const body = res.json();
  const unhappy = body.outcome !== 'answered' || !body.grounded;
  const vote = Math.random() < (unhappy ? 0.6 : 0.06) ? 'down' : 'up';
  if (Math.random() < 0.5) {
    http.post(`${AGENT_URL}/feedback`, JSON.stringify({ vote, trace_id: body.trace_id }), params);
  }
  sleep(0.1);
}
