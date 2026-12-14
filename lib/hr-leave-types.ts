// Leave types — shared by server pages and the browser forms (no server-only imports here).
export const LEAVE_TYPES = ['annual', 'medical', 'hospitalisation', 'emergency', 'compassionate', 'maternity', 'paternity', 'unpaid'] as const
export const LEAVE_LABEL: Record<string, string> = {
  annual: 'Annual', medical: 'Medical (MC)', hospitalisation: 'Hospitalisation', emergency: 'Emergency',
  compassionate: 'Compassionate', maternity: 'Maternity', paternity: 'Paternity', unpaid: 'Unpaid',
}
