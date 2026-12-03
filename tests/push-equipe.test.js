const {test}=require('node:test');
const assert=require('node:assert/strict');
test('avisos internos só vão para aparelhos da equipe ativa, nunca do portal',async()=>{
 process.env.SUPABASE_SERVICE_ROLE_KEY='x';const antes=global.fetch;
 global.fetch=async url=>({ok:true,status:200,json:async()=>String(url).includes('glr_staff')?[{user_id:'equipe'}]:[{endpoint:'https://a',user_id:'equipe'},{endpoint:'https://b',user_id:'cliente-portal'},{endpoint:'https://c',user_id:null}]});
 try{const subs=await require('../api/_push-db').assinaturasEquipe();assert.deepEqual(subs.map(s=>s.endpoint),['https://a']);}
 finally{global.fetch=antes;}
});
