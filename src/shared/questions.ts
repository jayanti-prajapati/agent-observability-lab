/** Realistic support questions used by the load generators and the demo UI's traffic switch. */
export const QUESTIONS = [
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

export const randomQuestion = () => QUESTIONS[Math.floor(Math.random() * QUESTIONS.length)];

/** Simulated user: mostly unhappy when the answer was not grounded or the run gave up. */
export function simulatedVote(grounded: boolean, answered: boolean): 'up' | 'down' {
  const unhappy = !answered || !grounded;
  return Math.random() < (unhappy ? 0.6 : 0.06) ? 'down' : 'up';
}
