export function normalizeProctorName(rawName: string | null | undefined): string {
  if (!rawName) return '';
  
  // 1. Lowercase
  let name = rawName.toLowerCase().trim();
  
  // 2. Strip titles (mr, mrs, ms, dr, prof, sri, smt)
  name = name.replace(/\b(mrs|mr|ms|prof|dr|sri|smt)\.?\s*/g, '');
  
  // 3. Strip designations and departments (e.g. ", AP/CSE", "- AsP/ECE", "(HOD)")
  name = name.replace(/[,|\-]\s*(ap|asp|prof|hod|faculty|dept|cse|ece|eee|mech|it|civil)\b.*?$/g, '');
  name = name.replace(/\b(ap|asp|prof|hod)\s*\/\s*[a-z]+\b/g, '');
  name = name.replace(/\([^)]*\)/g, '');
  
  // 4. Remove punctuation and spaces for normalized compare string
  name = name.replace(/[^a-z0-9]/g, '');
  
  return name;
}

export function extractProctorTokens(rawName: string | null | undefined): string[] {
  if (!rawName) return [];
  let name = rawName.toLowerCase().trim();
  name = name.replace(/\b(mrs|mr|ms|prof|dr|sri|smt)\.?\s*/g, '');
  name = name.replace(/[^a-z0-9\s]/g, ' ');
  return name.split(/\s+/).filter(t => t.length > 1);
}

export function fuzzyMatchProctor(normalizedInput: string, candidateAliases: string[]): boolean {
  if (!normalizedInput || candidateAliases.length === 0) return false;
  
  // 1. Exact match
  if (candidateAliases.includes(normalizedInput)) return true;
  
  // 2. Substring & length check
  for (const alias of candidateAliases) {
    if (!alias) continue;
    if (alias === normalizedInput) return true;
    if (alias.includes(normalizedInput) || normalizedInput.includes(alias)) {
      if (alias.length >= 4 && normalizedInput.length >= 4) {
        return true;
      }
    }
  }
  
  return false;
}

