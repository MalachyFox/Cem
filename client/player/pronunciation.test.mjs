import test from 'node:test';
import assert from 'node:assert/strict';
import {spokenName,spokenPhrases} from '../game/voice/names.cjs';
import {createRequire} from 'node:module';
const {phonemize}=createRequire(new URL('../game/voice/names.cjs',import.meta.url))('phonemizer');
for (const language of ['en-gb','en-us']){
    test('Cem is one syllable with a ch onset in '+language,async()=>{
        const phones=(await spokenPhrases("Hi, I'm Cem. That's Cem's house.",language)).join(' ');
        assert.equal(phones.split('tʃˈɛm').length,3);
        assert.ok(phones.includes('tʃˈɛmz'));
        assert.deepEqual(await spokenPhrases('Cem!',language),['tʃˈɛm']);
        const normal='I found cement. Time for lunch.';
        assert.deepEqual(await spokenPhrases(normal,language),await phonemize(normal,language));
    });
}
test('Speech recogniser variants refer to the player only in context',()=>{
    assert.equal(spokenName('Hey, Chem, where are you?','Cem'),'Hey, Cem, where are you?');
    assert.equal(spokenName('Ch em, where are you?','Cem'),'Cem, where are you?');
    assert.equal(spokenName('Gem Stop.','Cem'),'Cem Stop.');
    assert.equal(spokenName('Gem, stop.','Cem',{Gem:{}}),'Gem, stop.');
    assert.equal(spokenName('Hey Chem','Cem',{Chem:{}}),'Hey Chem');
    assert.equal(spokenName('A gem in the alchemy room.','Cem'),'A gem in the alchemy room.');
});
