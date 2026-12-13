// src에 이미지 경로를 입력하면 옅은 회색 자리표시자를 교체합니다.
// columns는 12열 기준입니다. 한쪽 면은 1~6, 양면은 1~12열을 쓸 수 있습니다.
export const images = [
  { id: 'print', side: 'left', row: 1, columns: 6, ratio: '7 / 6', src: '', alt: '판화 작업' },
  { id: 'clay', side: 'right', row: 1, columns: 3, ratio: '4 / 5', src: '', alt: '도자 작업' },
  { id: 'paper', side: 'left', row: 2, columns: 3, ratio: '4 / 5', src: '', alt: '종이 조형 작업' },
  { id: 'drawing', side: 'right', row: 2, columns: 6, ratio: '7 / 4', src: '', alt: '드로잉 작업' },
  { id: 'studio', side: 'spread', row: 3, columns: 12, ratio: '5 / 1', src: '', alt: '스튜디오 작업대' },
];

export const programmes = [
  { title: 'Pre-Studio', description: '재료와 감각 탐색', image: '' },
  { title: 'Studio', description: '관찰과 조형 실험', image: 'drawing' },
  { title: 'Pre-Foundation', description: '드로잉 기초', image: '' },
];

// Index에 넣을 이미지의 id를 왼쪽, 오른쪽 순서로 지정합니다.
export const indexRows = [['print', 'clay'], ['paper', 'studio']];
