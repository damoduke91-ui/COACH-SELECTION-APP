import { positions, type PickRow } from "./draftImport.ts";

const normal = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
const aliases: Record<string,string> = { BRI:"BRL", GC:"GCS", NM:"NTH", PA:"PTA", WB:"WBU", WBD:"WBU" };
const club = (value:string) => aliases[value.toUpperCase()] ?? value.toUpperCase();
const position = (value:string) => value.toUpperCase().split("/").map(s=>s.trim()).sort().join("/");
export type ListedPlayer = Pick<PickRow,"number"|"name"|"club"|"pos">;

export function parseList(rows: Record<string,unknown>[], year:number): ListedPlayer[] {
  if(rows.length<368) throw Error("Choose a playing list with at least 368 players.");
  const numbers=new Set<number>();
  return rows.map((row,i)=>{
    const fields=new Map(Object.entries(row).map(([k,v])=>[k.toLowerCase().replace(/[ _]/g,""),String(v??"").trim()]));
    const get=(key:string)=>fields.get(key) || "";
    const number=Number(get("playerno") || get("playernumber") || get("number"));
    const name=get("playername") || get("name");
    const team=get("club");
    const pos=position(get("pos") || get("position"));
    if(["year","season"].some(k=>get(k) && Number(get(k))!==year)) throw Error("Choose the "+year+" playing list.");
    if(!Number.isSafeInteger(number) || number<1 || !name || !team ||
       pos.split("/").some(p=>!positions.some(key=>key===p)))
      throw Error("Check the playing list headers and values at row "+(i+2)+".");
    if(numbers.has(number)) throw Error("Duplicate player number "+number+" in the playing list.");
    numbers.add(number);
    return {number,name,club:team,pos};
  });
}

export function compareList(rows:PickRow[], list:ListedPlayer[]) {
  const byNumber=new Map(list.map(p=>[p.number,p]));
  const issues:string[]=[];
  for(const p of rows){
    const expected=byNumber.get(p.number);
    const label="Pick "+p.pick+" · "+p.name+" (#"+p.number+")";
    if(!expected) issues.push(label+" is missing from the playing list.");
    else if(normal(p.name)!==normal(expected.name) || club(p.club)!==club(expected.club) ||
      position(p.pos)!==position(expected.pos))
      issues.push(label+" · "+p.club+" "+p.pos+" differs from "+expected.name+" · "+expected.club+" "+expected.pos+".");
  }
  return issues;
}
