'use strict';
const PISO=8;
const CONTAS=Object.freeze({shopee:'1784778033',ml:'3295870160'});
const noEscopo=(mkt,conta)=>Object.hasOwn(CONTAS,mkt)&&String(conta)===CONTAS[mkt];
const piso=(mkt,conta,anterior)=>noEscopo(mkt,conta)?PISO:(anterior??5);
module.exports={PISO,CONTAS,noEscopo,piso};
