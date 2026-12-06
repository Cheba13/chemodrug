import qrcode from 'qrcode-generator';
// QR для оплаты «на месте». Внутри — обычная https-ссылка на страницу оплаты кассы
// исполнителя, поэтому код наводят камерой телефона, а не сканером в приложении банка:
// готовую платёжную ссылку СБП кассы нам не отдают.
export function qrSvg(text,{size=260,margin=2}={}){
 if(typeof text!=='string'||!text)throw new Error('Нечего кодировать в QR');
 const qr=qrcode(0,'M');
 qr.addData(text);
 qr.make();
 const count=qr.getModuleCount(),total=count+margin*2;
 let path='';
 for(let row=0;row<count;row++)
  for(let col=0;col<count;col++)
   if(qr.isDark(row,col))path+='M'+(col+margin)+' '+(row+margin)+'h1v1h-1z';
 return '<svg xmlns="http://www.w3.org/2000/svg" width="'+size+'" height="'+size+'" viewBox="0 0 '+total+' '+total+'"'
  +' shape-rendering="crispEdges" role="img" aria-label="QR-код для оплаты">'
  +'<rect width="'+total+'" height="'+total+'" fill="#ffffff"/>'
  +'<path d="'+path+'" fill="#000000"/></svg>';
}
