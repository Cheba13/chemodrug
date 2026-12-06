(function(root){
 function findPaperBounds(data,width,height){
  let bestStart=0,bestEnd=height,run=-1,best=0,lastWhite=-1;
  for(let y=0;y<height;y++){let whites=0;for(let x=0;x<width;x+=3){const i=(y*width+x)*4;if(data[i]>248&&data[i+1]>248&&data[i+2]>248)whites++;}const fraction=whites/Math.ceil(width/3);
    if(fraction>.35){if(run<0)run=y;lastWhite=y;}
    else if(run>=0&&y-lastWhite>16){if(lastWhite+1-run>best){best=lastWhite+1-run;bestStart=run;bestEnd=lastWhite+1;}run=-1;}
  }
  if(run>=0&&lastWhite+1-run>best){best=lastWhite+1-run;bestStart=run;bestEnd=lastWhite+1;}
  if(best<height*.25)return {x:0,y:0,width,height};
  let left=width,right=0;const mid=Math.floor((bestStart+bestEnd)/2);for(let x=0;x<width;x++){const i=(mid*width+x)*4;if(data[i]>248&&data[i+1]>248&&data[i+2]>248){left=Math.min(left,x);right=Math.max(right,x);}}
  if(right-left<width*.6)return {x:0,y:bestStart,width,height:bestEnd-bestStart};
  return {x:left,y:bestStart,width:right-left+1,height:bestEnd-bestStart};
 }
 root.findPaperBounds=findPaperBounds;
})(typeof window!=='undefined'?window:globalThis);
