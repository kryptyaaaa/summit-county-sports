import test from 'node:test';
import assert from 'node:assert/strict';
import { withPhotoStory } from './photo-story.mjs';
const event={title:'Team A vs Team B',category:'Basketball',event_date:'2026-12-01',photographer:'Staff Photographer',gallery:['a.jpg','b.jpg'],published:true,auto_photo_story:true};
test('creates a photo essay with credits and actual count',()=>{const r=withPhotoStory(event);assert.equal(r.article_type,'PHOTO ESSAY');assert.match(r.article_body,/2 photographs/);assert.match(r.article_body,/Staff Photographer/);assert.equal(r.article_score,'');});
test('does not overwrite editorial articles',()=>{const e={...event,article_headline:'Existing recap'};assert.equal(withPhotoStory(e),e);});
test('drafts, missing facts and empty albums are not processed',()=>{for(const patch of [{published:false},{gallery:[]},{photographer:''},{event_date:''},{auto_photo_story:false}]){const e={...event,...patch};assert.equal(withPhotoStory(e),e);}});
test('includes submitted notes, does not infer score',()=>{const r=withPhotoStory({...event,summary:'Verified venue opening.',article_score:'99–0'});assert.match(r.article_body,/Verified venue opening/);assert.equal(r.article_score,'');});
