import type { BlogPost } from '../services/blogService';

export type ContentKind='images'|'carousels'|'videos'|'text'|'wordpress';
export type ContentFilter=ContentKind|'all';
export function postMedia(post:BlogPost):Array<{url:string;type:string;caption?:string}> {
  let value:any=post.media_assets || [];
  if(typeof value==='string')try{value=JSON.parse(value);}catch{value=[];}
  const items:Array<{url:string;type:string;caption?:string}>=(Array.isArray(value)?value:[]).filter(item=>item && typeof item.url==='string').map(item=>({url:item.url,type:item.type || 'image',caption:item.caption}));
  if(post.video_url && !items.some(item=>item.url===post.video_url))items.unshift({url:post.video_url,type:'video'});
  if(!items.length && post.featured_image)items.push({url:post.featured_image,type:'image'});
  return items;
}
export function isArticle(post:BlogPost):boolean {
  return Boolean(post.wordpress_post_id || post.wordpress_url || post.source==='wordpress' || (!post.social_platform && !post.post_format && post.source!=='chat'));
}
export function contentKind(post:BlogPost):ContentKind {
  const format=String(post.post_format || '').toLowerCase(),media=postMedia(post);
  if(format==='carousel')return 'carousels';
  if(['reel','short','video'].includes(format) || media.some(item=>item.type==='video'))return 'videos';
  if(media.filter(item=>item.type==='image').length>1)return 'carousels';
  if(['single_image','story','pin','image'].includes(format) || media.some(item=>item.type==='image'))return 'images';
  if(isArticle(post))return 'wordpress';
  return 'text';
}
export function matchesContent(post:BlogPost,filter:ContentFilter):boolean {
  return filter==='all' || (filter==='wordpress'?isArticle(post):contentKind(post)===filter);
}
export const contentLabels:Record<ContentKind,string>={images:'Image post',carousels:'Carousel',videos:'Reel / video',text:'Text only',wordpress:'WordPress / article'};
export function plainPostText(content:string):string {
  return String(content || '').replace(/<br\s*\/?\s*>|<\/p>/gi,'\n').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/[ \t]+/g,' ').trim();
}
