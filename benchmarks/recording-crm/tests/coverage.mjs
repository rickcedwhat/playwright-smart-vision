import fs from 'node:fs';
import path from 'node:path';
/** Validate claims and evidence references, never promote them to reviewed coverage. */
export function inspectCoverage(contract, manifest, root) {
  const errors=[];
  if (contract.schemaVersion!==1 || !Array.isArray(contract.required)) throw new Error('Unsupported acceptance contract');
  const ids=contract.required.map(row=>row.id);
  if (new Set(ids).size!==ids.length) throw new Error('Duplicate acceptance requirement');
  const rows=Array.isArray(manifest?.requirements)?manifest.requirements:[];
  if (manifest?.schemaVersion!==1 || manifest.contractId!==contract.id || manifest.revision!==contract.revision) errors.push('Missing or mismatched coverage manifest');
  const allowed=new Set([...ids,...(contract.optional||[]).map(row=>row.id)]);
  const seen=new Set();
  for (const row of rows) {
    if (!allowed.has(row.id) || seen.has(row.id)) errors.push(`Unknown or duplicate requirement: ${row.id}`);
    seen.add(row.id);
  }
  const requirements=ids.map(id=>{
    const row=rows.find(row=>row.id===id);
    const evidence=Array.isArray(row?.evidence)?row.evidence:[];
    const issues=[];
    if (!row || !['claimed','unmet','unresolved'].includes(row.status)) issues.push('Missing or invalid status');
    if (row?.status==='claimed' && !evidence.length) issues.push('Claim has no source evidence');
    for (const ref of evidence) {
      try {
        if (typeof ref.file!=='string' || path.isAbsolute(ref.file) || !Number.isInteger(ref.line) || ref.line<1 || typeof ref.note!=='string' || !ref.note.trim()) throw new Error('Invalid source reference');
        const file=path.resolve(root,ref.file), base=fs.realpathSync(root);
        if (!fs.realpathSync(file).startsWith(base+path.sep)) throw new Error('Evidence escapes submission');
        const lines=fs.readFileSync(file,'utf8').split('\n');
        if (ref.line>lines.length) throw new Error('Evidence line is outside source');
      } catch (error) {issues.push(error.message);}
    }
    errors.push(...issues.map(issue=>`${id}: ${issue}`));
    return {id,claimedStatus:row?.status||'unresolved',evidence,referenceIssues:issues,reviewStatus:'pending-independent-review'};
  });
  return {contractId:contract.id,revision:contract.revision,approval:contract.approval,requirements,errors,
    claimsComplete:requirements.every(row=>row.claimedStatus==='claimed'&&!row.referenceIssues.length)&&!errors.length,
    coverageAccepted:false,humanApproval:'pending',optional:contract.optional||[],outOfScope:contract.outOfScope||[]};
}
