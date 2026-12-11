export type UnitChangeRequest = {
  action:"relabel"|"convert"; stock_item_id:string; target_unit:string; dimension:string;
  old_size:number|null; new_size:number|null; reason?:string; operation_id?:string;
  expected?:Record<string,unknown>;
};
export type UnitQuote = {
  expected:{unit:string; quantity:number; cost:number|null; sale:number; minimum:number; volume:number|null; mass:number|null};
  unit:string; quantity:number; cost:number|null; sale:number; minimum:number; old_size:number; new_size:number;
};
const labels:Record<string,string> = {
  LT:"L",LTS:"L",LITRO:"L",LITROS:"L",QUILO:"KG",QUILOS:"KG",QUILOGRAMA:"KG",QUILOGRAMAS:"KG",
  BALDE:"BD",BALDES:"BD",GAL:"GL",GALAO:"GL",GALOES:"GL",UND:"UN",UNIDADE:"UN",UNIDADES:"UN",
};
export function stockLabel(unit:string) {
  const normalized=unit.trim().toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  return labels[normalized]??normalized;
}
