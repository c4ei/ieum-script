// 생성된 모든 계약이 물려받는 바탕(주인·재진입 방지)과 표준 템플릿(Token=ERC-20, Nft=ERC-721).
// 생성 코드에 그대로 들어가므로 감사하기 쉽게 짧고 평범하게 둔다.

export const BASE = `abstract contract IeumBase {
    address public owner;
    uint256 private _ieumLock = 1;

    constructor() { owner = msg.sender; }

    modifier onlyOwner() {
        require(msg.sender == owner, unicode"주인만 할 수 있어요");
        _;
    }

    modifier nonReentrant() {
        require(_ieumLock == 1, unicode"다시 들어올 수 없어요");
        _ieumLock = 2;
        _;
        _ieumLock = 1;
    }

    function _ieumPay(address to, uint256 amount) internal {
        (bool ok, ) = payable(to).call{value: amount}("");
        require(ok, unicode"보내기에 실패했어요");
    }
}`;

export const TOKEN = `abstract contract IeumToken is IeumBase {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed holder, address indexed spender, uint256 value);

    constructor(string memory name_, string memory symbol_, uint256 supply_) {
        name = name_;
        symbol = symbol_;
        _mint(msg.sender, supply_ * 10 ** 18);
    }

    function transfer(address to, uint256 value) public returns (bool) {
        _transfer(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) public returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) public returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            require(allowed >= value, unicode"허락된 양이 모자라요");
            allowance[from][msg.sender] = allowed - value;
        }
        _transfer(from, to, value);
        return true;
    }

    function _transfer(address from, address to, uint256 value) internal {
        require(to != address(0), unicode"받는 주소가 비었어요");
        require(balanceOf[from] >= value, unicode"잔액이 모자라요");
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }

    function _mint(address to, uint256 value) internal {
        require(to != address(0), unicode"받는 주소가 비었어요");
        totalSupply += value;
        balanceOf[to] += value;
        emit Transfer(address(0), to, value);
    }
}`;

export const NFT = `interface IIeumNftReceiver {
    function onERC721Received(address operator, address from, uint256 tokenId, bytes calldata data) external returns (bytes4);
}

abstract contract IeumNft is IeumBase {
    string public name;
    string public symbol;
    uint256 public totalSupply;
    mapping(uint256 => address) private _owners;
    mapping(address => uint256) private _balances;
    mapping(uint256 => address) private _approved;
    mapping(address => mapping(address => bool)) private _operators;
    mapping(uint256 => string) private _uris;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed holder, address indexed approved, uint256 indexed tokenId);
    event ApprovalForAll(address indexed holder, address indexed operator, bool approved);

    constructor(string memory name_, string memory symbol_) {
        name = name_;
        symbol = symbol_;
    }

    function supportsInterface(bytes4 id) public pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x80ac58cd || id == 0x5b5e139f;
    }

    function balanceOf(address who) public view returns (uint256) {
        require(who != address(0), unicode"주소가 비었어요");
        return _balances[who];
    }

    function ownerOf(uint256 tokenId) public view returns (address) {
        address o = _owners[tokenId];
        require(o != address(0), unicode"없는 번호예요");
        return o;
    }

    function tokenURI(uint256 tokenId) public view returns (string memory) {
        ownerOf(tokenId);
        return _uris[tokenId];
    }

    function approve(address to, uint256 tokenId) public {
        address o = ownerOf(tokenId);
        require(msg.sender == o || _operators[o][msg.sender], unicode"권한이 없어요");
        _approved[tokenId] = to;
        emit Approval(o, to, tokenId);
    }

    function getApproved(uint256 tokenId) public view returns (address) {
        ownerOf(tokenId);
        return _approved[tokenId];
    }

    function setApprovalForAll(address operator, bool approved) public {
        _operators[msg.sender][operator] = approved;
        emit ApprovalForAll(msg.sender, operator, approved);
    }

    function isApprovedForAll(address o, address operator) public view returns (bool) {
        return _operators[o][operator];
    }

    function transferFrom(address from, address to, uint256 tokenId) public {
        address o = ownerOf(tokenId);
        require(o == from, unicode"주인이 아니에요");
        require(to != address(0), unicode"받는 주소가 비었어요");
        require(msg.sender == o || _approved[tokenId] == msg.sender || _operators[o][msg.sender], unicode"권한이 없어요");
        delete _approved[tokenId];
        _balances[from] -= 1;
        _balances[to] += 1;
        _owners[tokenId] = to;
        emit Transfer(from, to, tokenId);
    }

    function safeTransferFrom(address from, address to, uint256 tokenId) public {
        safeTransferFrom(from, to, tokenId, "");
    }

    function safeTransferFrom(address from, address to, uint256 tokenId, bytes memory data) public {
        transferFrom(from, to, tokenId);
        if (to.code.length > 0) {
            require(IIeumNftReceiver(to).onERC721Received(msg.sender, from, tokenId, data) == 0x150b7a02, unicode"받을 수 없는 계약이에요");
        }
    }

    function _mintNft(address to, string memory uri) internal returns (uint256) {
        require(to != address(0), unicode"받는 주소가 비었어요");
        uint256 tokenId = ++totalSupply;
        _owners[tokenId] = to;
        _balances[to] += 1;
        _uris[tokenId] = uri;
        emit Transfer(address(0), to, tokenId);
        return tokenId;
    }
}`;

// 템플릿마다 스크립트에서 쓸 설정 이름(한글 별칭 포함)과 이미 쓰는 이름(겹치면 오류).
export const TEMPLATES = {
  Token: {
    base: 'IeumToken', src: [TOKEN],
    args: [{ key: 'name', ko: '이름', type: 'text' }, { key: 'symbol', ko: '기호', type: 'text' }, { key: 'supply', ko: '발행량', type: 'number' }],
    taken: ['name', 'symbol', 'decimals', 'totalSupply', 'balanceOf', 'allowance', 'transfer', 'approve', 'transferFrom', 'Transfer', 'Approval'],
    fns: { mint: { params: ['address', 'number'], ret: null, sol: '_mint' } },
  },
  Nft: {
    base: 'IeumNft', src: [NFT],
    args: [{ key: 'name', ko: '이름', type: 'text' }, { key: 'symbol', ko: '기호', type: 'text' }],
    taken: ['name', 'symbol', 'totalSupply', 'supportsInterface', 'balanceOf', 'ownerOf', 'tokenURI', 'approve', 'getApproved',
      'setApprovalForAll', 'isApprovedForAll', 'transferFrom', 'safeTransferFrom', 'Transfer', 'Approval', 'ApprovalForAll'],
    fns: { mint: { params: ['address', 'text'], ret: 'number', sol: '_mintNft' } },
  },
};
export const TEMPLATE_KO = { 토큰: 'Token', 대체불가토큰: 'Nft', 엔에프티: 'Nft' };
