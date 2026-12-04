export { pointInPolygon, signedArea as signedPolygonArea, along as pointAlongSegment, segmentLength } from "../plan";
import type { Pt as Point2 } from "../plan";
export function segmentNormal(a: Point2,b: Point2) { const l=Math.hypot(b.x-a.x,b.y-a.y)||1;return {x:-(b.y-a.y)/l,y:(b.x-a.x)/l}; }
export function projectPointOnSegment(p: Point2,a: Point2,b: Point2) { const x=b.x-a.x,y=b.y-a.y,l=Math.hypot(x,y)||1,t=((p.x-a.x)*x+(p.y-a.y)*y)/(l*l),point={x:a.x+t*x,y:a.y+t*y};return {t,point,offsetMm:t*l,onSegment:t>=0&&t<=1,distanceMm:Math.hypot(p.x-(a.x+Math.max(0,Math.min(1,t))*x),p.y-(a.y+Math.max(0,Math.min(1,t))*y))}; }
