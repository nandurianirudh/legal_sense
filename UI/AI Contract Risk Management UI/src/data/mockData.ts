// Mock data for the Contract Risk Management Tool

import { Contract, ClauseAnalysis, GoldenClause, RiskBreakdown } from '../types';

export const mockContracts: Contract[] = [
  {
    id: '1',
    name: 'Vendor Service Agreement - Acme Corp',
    dateUploaded: '2026-01-28',
    riskScore: 78,
    status: 'analyzed',
    industry: 'Technology',
    contractType: 'Service Agreement'
  },
  {
    id: '2',
    name: 'Software License Agreement - TechCo',
    dateUploaded: '2026-01-27',
    riskScore: 45,
    status: 'analyzed',
    industry: 'Technology',
    contractType: 'License Agreement'
  },
  {
    id: '3',
    name: 'Employment Contract - Jane Smith',
    dateUploaded: '2026-01-26',
    riskScore: 32,
    status: 'analyzed',
    industry: 'Human Resources',
    contractType: 'Employment'
  },
  {
    id: '4',
    name: 'Partnership Agreement - Global Partners LLC',
    dateUploaded: '2026-01-25',
    riskScore: 85,
    status: 'analyzed',
    industry: 'Legal',
    contractType: 'Partnership'
  },
  {
    id: '5',
    name: 'Lease Agreement - Downtown Office Space',
    dateUploaded: '2026-01-24',
    riskScore: 58,
    status: 'pending',
    industry: 'Real Estate',
    contractType: 'Lease'
  },
];

export const mockClauseAnalyses: ClauseAnalysis[] = [
  {
    id: 'clause-1',
    clauseType: 'Payment Terms',
    riskLevel: 'high',
    text: 'Payment shall be made within ninety (90) days from the date of invoice submission.',
    deviationSummary: 'This clause allows a 90-day payment window which increases working capital burden.',
    riskExplanation: [
      'Extended payment terms can severely impact cash flow and working capital',
      'Industry standard is 30-45 days for similar service agreements',
      'No provisions for early payment discounts or late payment penalties'
    ],
    suggestedClause: 'Payment shall be made within thirty (30) days from the date of invoice submission. A 2% discount shall apply for payments made within ten (10) days. Late payments shall accrue interest at 1.5% per month.',
    status: 'pending',
    startLine: 45,
    endLine: 46
  },
  {
    id: 'clause-2',
    clauseType: 'Termination',
    riskLevel: 'medium',
    text: 'Either party may terminate this agreement with 15 days written notice.',
    deviationSummary: 'Short termination notice period creates operational risk.',
    riskExplanation: [
      '15 days may be insufficient to find alternative vendors',
      'No distinction between termination for convenience vs. cause',
      'No provisions for transition assistance or knowledge transfer'
    ],
    suggestedClause: 'Either party may terminate this agreement for convenience with sixty (60) days written notice. In the event of termination, the service provider shall provide reasonable transition assistance for up to thirty (30) days.',
    status: 'pending',
    startLine: 78,
    endLine: 79
  },
  {
    id: 'clause-3',
    clauseType: 'Liability',
    riskLevel: 'high',
    text: 'Provider\'s total liability shall be limited to the fees paid in the preceding month.',
    deviationSummary: 'Extremely low liability cap creates significant financial risk.',
    riskExplanation: [
      'Liability cap is insufficient for potential damages from service failures',
      'Does not distinguish between different types of claims',
      'No carve-outs for gross negligence or willful misconduct'
    ],
    suggestedClause: 'Provider\'s total liability for any claims shall be limited to the total fees paid in the preceding twelve (12) months, except for claims arising from gross negligence, willful misconduct, or breach of confidentiality, which shall be unlimited.',
    status: 'pending',
    startLine: 102,
    endLine: 103
  },
  {
    id: 'clause-4',
    clauseType: 'Confidentiality',
    riskLevel: 'low',
    text: 'All parties agree to maintain confidentiality of proprietary information disclosed during the term of this agreement and for five (5) years thereafter.',
    deviationSummary: 'Clause is generally compliant with industry standards.',
    riskExplanation: [
      'Five-year confidentiality period is standard for most industries',
      'Covers information disclosed during the agreement term'
    ],
    suggestedClause: 'No changes recommended. This clause aligns with golden clause standards.',
    status: 'reviewed',
    startLine: 125,
    endLine: 127
  },
  {
    id: 'clause-5',
    clauseType: 'Indemnification',
    riskLevel: 'medium',
    text: 'Client agrees to indemnify and hold harmless the Provider from any and all claims arising from use of the services.',
    deviationSummary: 'One-sided indemnification creates unfair risk allocation.',
    riskExplanation: [
      'Client bears all risk, including for Provider\'s negligence',
      'No mutual indemnification provisions',
      'Overly broad scope of indemnification'
    ],
    suggestedClause: 'Each party shall indemnify the other from third-party claims arising from: (a) breach of this agreement, (b) negligence or willful misconduct, or (c) violation of applicable laws. Indemnification obligations shall not apply to claims caused by the indemnified party.',
    status: 'pending',
    startLine: 145,
    endLine: 147
  }
];

export const mockGoldenClauses: GoldenClause[] = [
  {
    id: 'golden-1',
    type: 'Payment Terms',
    definition: 'Clause defining pricing structure, fee schedules, rate cards, payment due dates, invoicing triggers, proration methodology, interest on delayed payments, restrictions on unilateral or indefinite withholding of payments, and anything related to billing or financial charges.',
    example: 'The fees set forth in Schedule A shall be invoiced monthly and paid within thirty (30) days of receipt. Any undisputed amounts not paid when due shall accrue interest at the rate of 1.5% per month until paid in full.',
    category: 'Financial Terms'
  },
  {
    id: 'golden-2',
    type: 'Term and Termination',
    definition: 'Clause defining contract duration, commencement and end conditions, automatic renewals, termination for cause, termination for convenience with notice, and settlement of obligations upon termination.',
    example: 'This Agreement shall commence on the Effective Date and continue for one (1) year unless earlier terminated in accordance with this Agreement. Either party may terminate upon thirty (30) days written notice.',
    category: 'Term and Termination'
  },
  {
    id: 'golden-3',
    type: 'Scope of Services',
    definition: 'Clause detailing services or products offered, deliverables, included and excluded services, party responsibilities for performance, and change control through mutual written agreement.',
    example: 'Provider shall perform the Services described in Exhibit A and deliver the specified deliverables in accordance with the terms of this Agreement.',
    category: 'General Provisions'
  },
  {
    id: 'golden-4',
    type: 'Confidentiality',
    definition: 'Clause defining confidential information, duration of confidentiality obligations, permitted disclosures, legal exceptions, and data handling or return/destruction upon termination.',
    example: 'Each party shall maintain in confidence all Confidential Information disclosed by the other party and shall not disclose such information except as expressly permitted under this Agreement.',
    category: 'Confidentiality'
  },
  {
    id: 'golden-5',
    type: 'Limitation of Liability',
    definition: 'Clause defining liability caps linked to fees paid, exclusion of indirect or consequential damages, and clearly defined carve-outs.',
    example: 'In no event shall either party be liable for any indirect, incidental, or consequential damages, and each party\'s aggregate liability shall not exceed the fees paid under this Agreement.',
    category: 'Risk Allocation'
  },
  {
    id: 'golden-6',
    type: 'Indemnity',
    definition: 'Clause limiting indemnity to third-party claims, typically fault-based such as negligence, breach, or infringement, with clear notice, defense, and cooperation obligations.',
    example: 'Provider agrees to indemnify, defend, and hold Client harmless from any third-party claims alleging that the Deliverables infringe any valid intellectual property rights.',
    category: 'Risk Allocation'
  },
  {
    id: 'golden-7',
    type: 'Intellectual Property',
    definition: 'Clause clearly distinguishing background and foreground IP, expressly defining ownership, license grants or assignments, and preventing implied transfer or future IP claims.',
    example: 'All Deliverables created under this Agreement shall be the sole and exclusive property of Client, while Provider retains ownership of its pre-existing intellectual property.',
    category: 'Intellectual Property'
  },
  {
    id: 'golden-8',
    type: 'Service Levels',
    definition: 'Clause defining measurable KPIs, response or resolution times, availability commitments, uptime percentages, or other quantifiable performance standards, whether or not remedies or service credits are included.',
    example: 'Provider shall meet the service levels set out in Appendix A, including response and resolution times based on incident priority, and performance shall be measured monthly.',
    category: 'General Provisions'
  },
  {
    id: 'golden-9',
    type: 'Governing Law & Jurisdiction',
    definition: 'Clause specifying governing law, exclusive jurisdiction, arbitration seat and venue if applicable, and ensuring no conflicting dispute resolution mechanisms.',
    example: 'This Agreement shall be governed by and construed in accordance with the laws of India, and the courts of Bengaluru shall have exclusive jurisdiction.',
    category: 'Dispute Resolution'
  },
  {
    id: 'golden-10',
    type: 'Force Majeure',
    definition: 'Clause defining events beyond reasonable control, notice obligations, mitigation requirements, suspension of obligations, and termination only after prolonged force majeure.',
    example: 'Neither party shall be liable for failure or delay in performance due to events beyond its reasonable control, provided the affected party promptly notifies the other party and resumes performance when practicable.',
    category: 'General Provisions'
  }
];

export const mockRiskBreakdown: RiskBreakdown[] = [
  { category: 'Payment Terms', riskLevel: 'high', count: 3 },
  { category: 'Termination', riskLevel: 'medium', count: 2 },
  { category: 'Liability', riskLevel: 'high', count: 4 },
  { category: 'Confidentiality', riskLevel: 'low', count: 1 },
  { category: 'Indemnification', riskLevel: 'medium', count: 2 }
];

export const mockContractDocument = `
SERVICE AGREEMENT

This Service Agreement ("Agreement") is entered into as of January 15, 2026 ("Effective Date"), by and between:

ACME CORPORATION
123 Business Street
New York, NY 10001
("Client")

and

VENDOR SERVICES LLC
456 Provider Avenue
Boston, MA 02101
("Provider")

WHEREAS, Client desires to engage Provider to perform certain services; and
WHEREAS, Provider agrees to perform such services subject to the terms and conditions set forth herein;

NOW, THEREFORE, in consideration of the mutual covenants and agreements contained herein, the parties agree as follows:

1. SERVICES
Provider shall provide technology consulting services as described in Exhibit A attached hereto.

2. TERM
This Agreement shall commence on the Effective Date and continue for a period of twelve (12) months, unless earlier terminated in accordance with Section 8.

3. COMPENSATION
3.1 Fees. Client shall pay Provider a monthly fee of $50,000 for the services rendered.
3.2 Payment Terms. Payment shall be made within ninety (90) days from the date of invoice submission.
3.3 Expenses. Client shall reimburse Provider for reasonable out-of-pocket expenses incurred in connection with the services.

4. INTELLECTUAL PROPERTY
All work product created by Provider shall become the property of Client upon payment. Provider retains rights to its pre-existing methodologies and tools.

5. CONFIDENTIALITY
All parties agree to maintain confidentiality of proprietary information disclosed during the term of this agreement and for five (5) years thereafter.

6. LIABILITY
6.1 Limitation. Provider's total liability shall be limited to the fees paid in the preceding month.
6.2 No Consequential Damages. Neither party shall be liable for indirect, consequential, or punitive damages.

7. INDEMNIFICATION
Client agrees to indemnify and hold harmless the Provider from any and all claims arising from use of the services.

8. TERMINATION
Either party may terminate this agreement with 15 days written notice.

9. GENERAL PROVISIONS
This Agreement shall be governed by the laws of the State of New York.

IN WITNESS WHEREOF, the parties have executed this Agreement as of the date first written above.

ACME CORPORATION                    VENDOR SERVICES LLC

_________________________          _________________________
John Smith, CEO                     Jane Doe, President
Date: January 15, 2026             Date: January 15, 2026
`;
