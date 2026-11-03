/**
 * The tutorial's sample contract (§12.3): clearly fake, for the tutorial only. The .docx in
 * apps/web/public is generated from this text (`pnpm tutorial:contract`), and step 2 highlights
 * `SAMPLE_CLAUSE`, one of its paragraphs, so the two cannot drift apart.
 */

export interface SampleContractSection {
  heading: string;
  paragraphs: readonly string[];
}

/** The paragraph step 2 highlights: the severability clause. */
export const SAMPLE_CLAUSE =
  'If any provision of this Agreement is held by a court of competent jurisdiction to be ' +
  'invalid or unenforceable, that provision will be enforced to the maximum extent permissible, ' +
  'and the remaining provisions of this Agreement will continue in full force and effect.';

export const SAMPLE_CONTRACT = {
  /** Shown in the viewer's toolbar. */
  fileName: '[SAMPLE] Consulting agreement.docx',
  /** Served from apps/web/public. */
  url: '/samples/tutorial-contract.docx',
  /** Running head on every page. */
  header: '[SAMPLE] Fictional contract for the tutorial. Not a real agreement.',
  title: '[SAMPLE] CONSULTING SERVICES AGREEMENT',
  preamble:
    'This Consulting Services Agreement (the "Agreement") is made on January 1, 2026 between ' +
    'Example Client LLC (the "Client") and Sample Consulting Co. (the "Consultant"). Both ' +
    'parties are fictional.',
  sections: [
    {
      heading: '1. Services',
      paragraphs: [
        'The Consultant will provide the advisory services described in Schedule A (the ' +
          '"Services"). The Consultant will perform the Services in a professional manner, ' +
          'using reasonable skill and care.',
      ],
    },
    {
      heading: '2. Fees and Payment',
      paragraphs: [
        'The Client will pay the Consultant the fees set out in Schedule A. The Consultant will ' +
          'invoice the Client monthly, and the Client will pay each undisputed invoice within ' +
          'thirty (30) days of receiving it.',
      ],
    },
    {
      heading: '3. Term and Termination',
      paragraphs: [
        'This Agreement begins on the date above and continues for twelve (12) months, unless ' +
          'terminated earlier. Either party may terminate this Agreement for convenience by ' +
          'giving the other party thirty (30) days written notice.',
      ],
    },
    {
      heading: '4. Confidentiality',
      paragraphs: [
        'Each party will keep the other party’s Confidential Information secret and will use ' +
          'it only to perform this Agreement. This obligation continues for two (2) years after ' +
          'this Agreement ends.',
      ],
    },
    {
      heading: '5. Limitation of Liability',
      paragraphs: [
        'Neither party will be liable for any indirect, incidental, or consequential damages ' +
          'arising out of this Agreement. Each party’s total liability under this Agreement ' +
          'will not exceed the fees paid in the twelve (12) months before the claim.',
      ],
    },
    { heading: '6. Severability', paragraphs: [SAMPLE_CLAUSE] },
    {
      heading: '7. Governing Law',
      paragraphs: [
        'This Agreement is governed by the laws of the State of [SAMPLE STATE], without regard ' +
          'to its conflict of laws rules.',
      ],
    },
    {
      heading: '8. Entire Agreement',
      paragraphs: [
        'This Agreement, including its schedules, is the entire agreement between the parties ' +
          'about its subject matter and replaces all earlier agreements and understandings.',
      ],
    },
  ] satisfies readonly SampleContractSection[],
  signatures: [
    'EXAMPLE CLIENT LLC  By: ____________________  Name: [SAMPLE NAME]',
    'SAMPLE CONSULTING CO.  By: ____________________  Name: [SAMPLE NAME]',
  ],
} as const;
