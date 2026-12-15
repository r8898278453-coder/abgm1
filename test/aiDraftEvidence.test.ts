import assert from 'node:assert/strict';
import { selectDraftReview, parseMarketingDraft, draftKnowledgeContext } from '../server/aiDraftEvidence';

const review = { id:'r1', company_id:'a', content:'Saved review' };
assert.equal(selectDraftReview([review],'a','r1'),review);
assert.equal(selectDraftReview([review],'b','r1'),null);
assert.equal(selectDraftReview([review,review],'a','r1'),null);
assert.equal(selectDraftReview([review],'a','r2'),null);
const draft = { headline:'Hello',caption:'Contact us',callToAction:'Contact',googlePostSnippet:'Contact us',hashtags:['#Local'],reelScript:[1,2,3].map(n=>({scene:String(n),visual:'Text',audio:'Voice'})) };
assert.deepEqual(parseMarketingDraft(draft),draft);
assert.equal(parseMarketingDraft({...draft,caption:''}),null);
assert.equal(parseMarketingDraft({...draft,hashtags:[42]}),null);
assert.equal(parseMarketingDraft({...draft,reelScript:[]}),null);
assert.equal(parseMarketingDraft({raw:'error'}),null);
assert.equal(parseMarketingDraft({...draft,caption:'x'.repeat(10001)}),null);
assert.equal(parseMarketingDraft({...draft,success:false}).caption,'Contact us');
assert.deepEqual(draftKnowledgeContext([{id:'a',label:'L',excerpt:'Text'},{id:2,excerpt:'bad'}]),[{id:'a',label:'L',excerpt:'Text'}]);
assert.equal(draftKnowledgeContext([{id:'a',excerpt:'x'.repeat(3000)}])[0].excerpt.length,2000);
