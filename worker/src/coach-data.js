/**
 * Fixed benchmark tasks. Using the same tasks (and equivalent read-aloud passages of matched difficulty)
 * makes scores comparable across assessments, so progress graphs reflect real change.
 */

export const READ_ALOUD_PASSAGES = [
  "Good communication is a skill that anyone can build. When we speak clearly, choose our words carefully and pause at the right moments, other people find it easier to understand and trust us. Practising a little every day makes a real difference.",
  "Many successful teams share one habit: they listen before they respond. A good listener asks thoughtful questions, summarises what they heard and checks for agreement. This simple routine prevents misunderstandings and saves time.",
  "Presenting an idea at work is easier when you prepare a clear structure. Start with your main point, give one strong reason, support it with an example, and finish by repeating the point. Your audience will remember it.",
];

export const STANDARD_BENCHMARK = "standard_v1";

export function standardBenchmarkTasks(round) {
  const passage = READ_ALOUD_PASSAGES[round % READ_ALOUD_PASSAGES.length];
  return [
    {
      key: "intro",
      skill: "professional introduction",
      prompt: "Please introduce yourself professionally, as you would to a new manager: your role or studies, your experience, and one thing you are proud of. Speak for about one minute.",
      seconds: 60,
    },
    {
      key: "read_aloud",
      skill: "pronunciation and clarity",
      prompt: `Please read this passage aloud at a natural pace:\n\n"${passage}"`,
      referenceText: passage,
      seconds: 45,
    },
    {
      key: "experience",
      skill: "storytelling and past tenses",
      prompt: "Describe a challenge you faced at work, in your studies or in daily life, and explain how you handled it and what happened in the end.",
      seconds: 75,
    },
    {
      key: "opinion",
      skill: "organising an argument",
      prompt: "Do you think it is better to work from home or from an office? Give your opinion, your main reason, and an example.",
      seconds: 60,
    },
  ];
}

export const INTAKE_QUESTIONS = [
  { key: "goals", question: "What would you most like to improve? For example: spoken English, confidence in meetings, job interviews, presentations, talking to management, public speaking nerves, leadership communication, or everyday conversations." },
  { key: "context", question: "Tell me a little about your work or studies, and the situations where you need to communicate well." },
  { key: "experience", question: "How much public speaking or presenting have you done so far, and how do you usually feel about it?" },
  { key: "language", question: "Which language would you like me to use when explaining difficult points — English, Malayalam, Hindi, Tamil or Arabic?" },
];

export const SKILLS = [
  { key: "fluency", label: "Fluency", weight: 0.15 },
  { key: "grammar", label: "Grammar", weight: 0.15 },
  { key: "vocabulary", label: "Vocabulary", weight: 0.1 },
  { key: "pronunciation", label: "Pronunciation", weight: 0.15 },
  { key: "clarity", label: "Speaking clarity", weight: 0.1 },
  { key: "sentence_formation", label: "Sentence formation", weight: 0.1 },
  { key: "confidence", label: "Confidence indicators", weight: 0.1 },
  { key: "pace", label: "Speaking pace", weight: 0.05 },
  { key: "organization", label: "Organisation of thoughts", weight: 0.05 },
  { key: "effectiveness", label: "Overall effectiveness", weight: 0.05 },
];

export const WEIGHTS_VERSION = "w1-2026-11";

export const SCENARIOS = [
  { key: "job_interview", title: "Job interview", aiRole: "a friendly but thorough hiring manager", goal: "Answer common interview questions clearly, using STAR for experience questions." },
  { key: "management_meeting", title: "Management meeting", aiRole: "a senior manager who wants a short status update", goal: "Give a clear, structured update and handle a follow-up question." },
  { key: "customer_meeting", title: "Customer meeting", aiRole: "a customer evaluating your solution", goal: "Understand their needs, explain value simply and agree next steps." },
  { key: "sales_presentation", title: "Sales presentation", aiRole: "a busy prospect", goal: "Open strongly, present benefits, handle an objection and ask for the next step." },
  { key: "technical_presentation", title: "Technical presentation", aiRole: "a mixed audience of technical and non-technical listeners", goal: "Explain a technical idea in plain language with one example." },
  { key: "public_speaking", title: "Public speaking", aiRole: "an audience member at a community event", goal: "Deliver a short talk with a clear opening and closing." },
  { key: "business_negotiation", title: "Business negotiation", aiRole: "a supplier negotiating price and terms", goal: "Negotiate firmly and politely, trading concessions." },
  { key: "salary_negotiation", title: "Salary negotiation", aiRole: "an HR manager making an offer", goal: "Ask for a better package confidently, with reasons." },
  { key: "team_meeting", title: "Team meeting", aiRole: "a colleague in a weekly team meeting", goal: "Share your view and build on others' ideas." },
  { key: "leadership", title: "Leadership discussion", aiRole: "a team member who is unhappy about a change", goal: "Explain the decision, listen, and keep the team motivated." },
  { key: "telephone", title: "Telephone call", aiRole: "a receptionist or service agent on the phone", goal: "Make a clear request on the phone and confirm details." },
  { key: "social", title: "Social conversation", aiRole: "a friendly new acquaintance", goal: "Keep a relaxed conversation going with questions and short stories." },
  { key: "networking", title: "Networking event", aiRole: "a professional you meet at an industry event", goal: "Introduce yourself, find common ground and exchange contacts." },
  { key: "complaint", title: "Customer complaint", aiRole: "an upset customer", goal: "Stay calm, acknowledge the problem and agree a solution." },
  { key: "difficult_conversation", title: "Difficult workplace conversation", aiRole: "a colleague who keeps missing deadlines", goal: "Raise the issue assertively and agree a plan." },
  { key: "conflict", title: "Conflict resolution", aiRole: "two colleagues' manager mediating a disagreement (you represent one side)", goal: "Explain your side calmly and look for a shared solution." },
  { key: "storytelling", title: "Storytelling", aiRole: "an interested listener", goal: "Tell a short story with a beginning, a turning point and an ending." },
  { key: "self_intro", title: "Introducing yourself professionally", aiRole: "a new colleague or client", goal: "Give a confident 30–60 second introduction." },
];
