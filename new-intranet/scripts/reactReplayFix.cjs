/**
 * React 묶음(Next 15 안에 든 판)의 오류 하나를 빌드할 때 고친다. next.config.ts 가 브라우저용 react-dom 파일에만 건다.
 *
 * 증상: 내용이 많은 화면을 처음 열 때, 서버가 보낸 화면을 이어받지 못하고(React 오류 418) 전체를 지웠다 다시 그린다.
 * 원인: 태그의 자식이 아직 덜 도착해 잠깐 멈췄다 그 태그부터 되풀이할 때, 어디까지 이어받았는지 가리키는 자리를 되돌리지 않는다.
 *       그래서 이미 이어받은 태그를 그 안쪽에서 또 찾다가 「다르다」고 본다. 화면이 크고 나눠 도착할수록 잦다.
 * 고침: React 19.3 의 공식 고침(replaySuspendedUnitOfWork 의 case 5)을 그대로 옮긴다.
 * 고칠 자리가 하나로 찾아지지 않으면 빌드를 멈춘다: Next 를 올려 React 가 이미 고쳐졌으면 이 파일과 next.config.ts 의 webpack 부분을 지운다.
 */
const FROM = `    case 5:
      resetHooksOnUnwind(next);
    default:
      unwindInterruptedWork(current, next),`;
const TO = `    case 5:
      resetHooksOnUnwind(next);
      if (next === hydrationParentFiber) {
        if (isHydrating) {
          popToNextHostParent(next);
          if (null != next.stateNode) nextHydratableInstance = next.stateNode;
        } else {
          popToNextHostParent(next);
          isHydrating = !0;
        }
      }
    default:
      unwindInterruptedWork(current, next),`;

module.exports = function reactReplayFix(source) {
  if (source.split(FROM).length !== 2)
    throw new Error("scripts/reactReplayFix.cjs: react-dom 에서 고칠 자리를 찾지 못했습니다. Next·React 를 올렸으면 이미 고쳐졌는지 보고, 고쳐졌으면 이 파일과 next.config.ts 의 webpack 설정을 지우세요.");
  return source.replace(FROM, () => TO);
};
