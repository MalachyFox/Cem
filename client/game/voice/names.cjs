const phonemize=(...args)=>require('phonemizer').phonemize(...args);

// The name is a single syllable: the initial consonant of chess + the vowel and m of them.
// Give Kokoro the actual sounds so normal English spelling rules cannot turn the C into /s/ or /k/.
async function spokenPhrases(text,language){
    text=text.replace(/\bcem([234])\b/ig,(_,n)=>'Cem '+({2:'two',3:'three',4:'four'})[n]);
    if(!/\bcem\b/i.test(text))return phonemize(text,language);
    const parts=text.split(/(\bcem\b(?:['’]s\b)?)/i);
    const phrases=[''];
    for(let i=0;i<parts.length;i++){
        const s=parts[i].trim();
        if(!s)continue;
        if(i%2){
            phrases[phrases.length-1]+=' tʃˈɛm'+(s.length>3?'z':'')+' ';
        }else{
            if(!/[\p{L}\p{N}]/u.test(s)){
                if(/[.,?!;:]/.test(s))phrases.push('');
                continue;
            }
            const words=(await phonemize(s,language)).filter(v=>v.trim().length);
            if(words.length){
                phrases[phrases.length-1]+=words[0];
                phrases.push(...words.slice(1));
            }
            if(/[.,?!;:]$/.test(s))phrases.push('');
        }
    }
    return phrases.map(s=>s.trim().replace(/\s+/g,' ')).filter(Boolean);
}
// Normalise alternative speech-recognition spellings only for the spoken channel.
function spokenName(text,name,players={}){
    if(name!=='Cem')return text;
    const online=new Set(Object.keys(players).map(n=>n.toLowerCase()));
    const canonical=word=>online.has(word.toLowerCase())?word:name;
    // Keep the ordinary noun "gem" intact outside a direct address.
    return text.replace(/\b(?:chemm?|ch[- ]em)\b/gi,canonical)
        .replace(/^(?:hey[,\s]+)?gem(?=[,!?]|\s+stop\b|$)/i,
            greeting=>greeting.replace(/gem$/i,canonical));
}
module.exports={spokenPhrases,spokenName};
