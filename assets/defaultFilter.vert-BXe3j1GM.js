import{C as e,R as t}from"./Geometry-DVsJOWVy.js";var n=new t;function r(t,r,i,a,o=!1){let s=n;s.minX=0,s.minY=0,s.maxX=t.width/a|0,s.maxY=t.height/a|0;let c=e.getOptimalTexture(s.width,s.height,a,!1,o);return c.source.uploadMethodId=`image`,c.source.resource=t,c.source.alphaMode=`premultiply-alpha-on-upload`,c.frame.width=r/a,c.frame.height=i/a,c.source.emit(`update`,c.source),c.updateUvs(),c}var i=`in vec2 aPosition;
out vec2 vTextureCoord;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

vec4 filterVertexPosition( void )
{
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0*uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;

    return vec4(position, 0.0, 1.0);
}

vec2 filterTextureCoord( void )
{
    return aPosition * (uOutputFrame.zw * uInputSize.zw);
}

void main(void)
{
    gl_Position = filterVertexPosition();
    vTextureCoord = filterTextureCoord();
}
`;export{r as n,i as t};