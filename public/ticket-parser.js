(function(root){
  function parseTicketText(text){
    const normalized=String(text||'').normalize('NFKC').replace(/\r/g,'').replace(/[–—]/g,'-');
    const lines=normalized.split('\n').map(s=>s.trim()).filter(Boolean);let train='',car='',seat='';
    const header=lines.findIndex(s=>/ПОЕЗД|TRAIN/i.test(s)&&/ВАГОН|COACH|CARRIAGE/i.test(s));
    if(header>=0){for(const line of lines.slice(header+1,header+4)){const m=line.match(/^\D*(\d{1,4}[А-ЯA-Z]?)[ \t]+(\d{1,2})[ \t]+(\d{1,3})/i);if(m){train=m[1];car=m[2];seat=m[3];break;}}}
    if(!train||!car||!seat){const row=lines.slice(0,18).map(l=>l.match(/^\s*(\d{1,4}[А-ЯA-Z]?)\s+(\d{1,2})\s+(\d{1,3})\s*$/i)).find(Boolean);if(row){train=row[1];car=row[2];seat=row[3];}}
    if(!train){const m=normalized.match(/(?:ПОЕЗД|TRAIN)\s*(?:№|N)?\s*[:#-]?\s*(\d{1,4}[А-ЯA-Z]?)/i);if(m)train=m[1];}
    if(!car){const m=normalized.match(/(?:ВАГОН|COACH|CARRIAGE)\s*(?:№|N)?\s*[:#-]?\s*(\d{1,2})/i);if(m)car=m[1];}
    if(!seat){const m=normalized.match(/(?:МЕСТО|SEAT)\s*[:#-]?\s*(\d{1,3})/i);if(m)seat=m[1];}
    const time=normalized.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
    const date=normalized.match(/\b(0?[1-9]|[12]\d|3[01])[./](0?[1-9]|1[0-2])[./](20\d{2})\b/);
    const station=/ЛЕНИНГРАД|МОСКВА[ -]+ОКТЯБР/i.test(normalized)?'len':/ЯРОСЛАВСК(?:ИЙ|ОГО|ОМ)\s+ВОКЗАЛ|МОСКВА[ -]+ЯРОСЛАВ/i.test(normalized)?'yar':/КАЗАНСК(?:ИЙ|ОГО|ОМ)\s+ВОКЗАЛ|МОСКВА[ -]+КАЗАН/i.test(normalized)?'kaz':/КУРСК(?:ИЙ|ОГО|ОМ)\s+ВОКЗАЛ|МОСКВА[ -]+КУРСК/i.test(normalized)?'kur':'';
    return {train,seat:seat?String(Number(seat)):'',car:car?String(Number(car)):'',time:time?time[1].padStart(2,'0')+':'+time[2]:'',date:date?date[3]+'-'+date[2].padStart(2,'0')+'-'+date[1].padStart(2,'0'):'',station};
  }
  function ticketDateStatus(ticket,now=Date.now()){
    if(!ticket.date||!ticket.time)return 'incomplete';
    const when=Date.parse(ticket.date+'T'+ticket.time+':00+03:00');
    if(!Number.isFinite(when))return 'incomplete';
    if(when<=now)return 'expired';
    if(when>now+90*86400e3)return 'too_early';
    return 'current';
  }
  root.parseTicketText=parseTicketText;root.ticketDateStatus=ticketDateStatus;
})(typeof window!=='undefined'?window:globalThis);
