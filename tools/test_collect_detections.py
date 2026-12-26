"""collect_detections.py の確認。使うIPは実在の攻撃とは無関係で、所在地も作り物。

使い方: python -m unittest tools/test_collect_detections.py
"""
import ipaddress, json, pathlib, sys, tempfile, unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import collect_detections as c

# ip() は世界で使えるアドレスだけを通すので、試験では説明用のアドレス（203.0.113.0/24 など）も通す
allow = mock.patch.object(c, 'ip', lambda s: (lambda v: v if v.startswith(('203.0.113.', '198.51.100.', '192.0.2.', '2001:db8')) else None)(s.strip().strip('"').strip('[]')))


class FakeGeo:
    place = {'203.0.113': ('JP', 'Tokyo', 'Chiyoda City', 35.6906, 139.77), '198.51.100': ('JP', 'Osaka', 'Osaka', 34.69, 135.5), '192.0.2': ('US', 'California', 'San Jose', 37.3, -121.9)}

    def __call__(self, a):
        k = a.rsplit('.', 1)[0]; cc, st, ci, la, lo = self.place[k]
        if a == '203.0.113.99': ci, la, lo = 'Tokyo', 35.6895, 139.692
        return dict(country_code=cc, state1=st, city=ci, latitude=la, longitude=lo), dict(autonomous_system_number=64496, autonomous_system_organization='Example Net')

    def crowd(self, points): return {p: 5_000_000 if p[0] == 35.6906 else 10 for p in points}, 6_000_000, 8_000_000


class Collect(unittest.TestCase):
    def test_ip_drops_private_and_broken(self):
        self.assertIsNone(c.ip('10.0.0.1')); self.assertIsNone(c.ip('192.168.1.1')); self.assertIsNone(c.ip('999.1.1.1')); self.assertIsNone(c.ip('example.com')); self.assertEqual(c.ip(' 8.8.8.8 '), '8.8.8.8')

    def test_parse_each_format(self):
        with allow:
            self.assertEqual(list(c.parse('https://a/ssh.txt', '# 見出し\n203.0.113.5\n\n2001:db8::1\nこわれた行\n')), ['203.0.113.5', '2001:db8::1'])
            j = c.parse('https://a/ipblocklist.json', json.dumps([dict(ip_address='203.0.113.7', port=443, status='online', first_seen='2026-12-01 10:00:00', last_online='2026-12-20', malware='X')]))
            self.assertEqual(j, {'203.0.113.7': dict(first='2026-12-01', last='2026-12-20', malware='X', port=443, status='online')})
            t = c.parse('https://dataplane.org/signals/sshpwauth.txt', '# 見出し | a | 203.0.113.1 | 2026-12-20 01:02:03 | x\n64496        |  EXAMPLE-NET, JP                 |      203.0.113.8  |  2026-12-20 01:02:03  |  sshpwauth\n64496  |  B  |  203.0.113.9  |  こわれた時刻  |  sshpwauth\n')
            self.assertEqual(t, {'203.0.113.8': dict(seen='2026-12-20T01:02:03Z', asn=64496)})

    def test_level_counts_organisations_not_lists(self):
        k = c.KEY.index
        self.assertEqual(c.level({0}, {k('ssh')}), 0); self.assertEqual(c.level({0}, {k('ssh'), k('mail')}), 1); self.assertEqual(c.level({0}, {k('ssh'), k('strong')}), 1)
        self.assertEqual(c.level({0, 1, 2}, {k('ssh')}), 2); self.assertEqual(c.level({2}, {k('c2')}), 2)

    def test_two_organisations_need_a_fresh_sighting(self):
        k, now = {c.KEY.index('ssh')}, '2026-12-26T09:00:00+09:00'   # 協定世界時の0時
        self.assertEqual([c.level({0, 1}, k, s, now) for s in ('2026-12-25T00:00:00Z', '2026-12-24T23:59:59Z', None)], [2, 1, 1]); self.assertEqual(c.level({1}, k, '2026-12-25T23:00:00Z', now), 0)

    def test_only_tokyo_is_kept_and_sorted(self):
        with tempfile.TemporaryDirectory() as d, allow:
            f = pathlib.Path(d); put = lambda i, j, s: (f / c.name(c.SOURCES[i]['files'][j][0])).write_text(s)
            put(0, 0, '203.0.113.1\n203.0.113.2\n198.51.100.1\n192.0.2.1\n203.0.113.99\n'); put(0, 1, '203.0.113.2\n'); put(2, 0, '203.0.113.3\n203.0.113.1\n'); put(0, 9, '203.0.113.1\n203.0.113.4\n')
            line = lambda a, t, n: f'{n} | A | {a} | {t} | x\n'; put(1, 0, line('203.0.113.1', '2026-12-20 01:02:03', 64499)); put(1, 1, line('203.0.113.1', '2026-12-19 01:02:03', 64498))   # 番号も、新しいほうを残す
            seen, info = c.merge(f); out = c.build(seen, info, FakeGeo(), lambda la, lo: 0, ['千代田区'], '2026-12-26T00:00:00+09:00')
        self.assertEqual((out['world'], out['jp'], out['tokyo']), (7, 6, 5)); self.assertEqual([(r['ip'], r['lv']) for r in out['ips']], [('203.0.113.1', 2), ('203.0.113.2', 1), ('203.0.113.3', 0), ('203.0.113.4', 0), ('203.0.113.99', 0)])
        k = c.KEY.index; one = out['ips'][0]; self.assertEqual((one['src'], one['by'], one['note']), ([0, 1, 2], [[k('ssh')], [k('ssh'), k('remote')], [k('scan')]], dict(seen='2026-12-20T01:02:03Z', asn=64499))); self.assertEqual(out['ips'][3]['kind'], [k('scan')])   # 種類の記載がないもの
        p = {r['ip']: out['points'][r['pt']] for r in out['ips']}; self.assertEqual(p['203.0.113.99']['ward'], -1); self.assertTrue(all(q['rough'] for q in p.values())); self.assertEqual([s['tokyo'] for s in info], [4, 1, 2, 0]); self.assertIsNone(info[3]['at'])

    def test_operator_number_fills_the_gap(self):
        class G(FakeGeo):
            def __call__(self, a): return super().__call__(a)[0], dict(autonomous_system_number=64496, autonomous_system_organization='A') if a == '203.0.113.2' else {}
        seen = {a: dict(src={1: {0}}, kind={0}, note=dict(seen='2026-12-25T00:00:00Z', **n)) for a, n in (('203.0.113.1', dict(asn=64500)), ('203.0.113.2', dict(asn=64496)), ('203.0.113.3', {}))}
        out = c.build(seen, [dict(name=str(i)) for i in range(4)], G(), lambda la, lo: 0, ['千代田区'], '2026-12-26T00:00:00+09:00'); by = {r['ip'][-1]: (out['operators'][r['op']], r['note'].get('asn')) for r in out['ips']}
        self.assertEqual(by, {'1': ([64500, c.NAMELESS], None), '2': ([64496, 'A'], None), '3': ([None, '不明'], None)})

    def test_catalog_keeps_every_ip(self):
        d = c.catalog({'203.0.113.9': dict(src={0, 1}, kind={0, 10}), '192.0.2.1': dict(src={2}, kind={8}), '2001:db8::1': dict(src={0}, kind={1})}); v, x, k = [], 0, 0
        for b in __import__('base64').b64decode(d['b64']):
            x |= (b & 127) << k; k += 7
            if b < 128: v.append(x); x = k = 0
        a, b = (int(ipaddress.ip_address(s)) for s in ('192.0.2.1', '203.0.113.9')); self.assertEqual(v, [a, 4, 256, b - a, 3, 1025]); self.assertEqual(d['v6'], [['2001:db8::1', 1, 2]]); self.assertEqual(d['n'], 2)

    def test_ranges_join_and_split(self):
        class G:
            asn = {4: [(ipaddress.ip_network('203.0.113.0/25'), dict(autonomous_system_number=64496, autonomous_system_organization='A')), (ipaddress.ip_network('203.0.113.128/25'), dict(autonomous_system_number=64497, autonomous_system_organization='B'))]}
            def tokyo(self): b = int(ipaddress.ip_address('203.0.113.0')); return [(b, 64, (1.0, 1.0), 'X'), (b + 64, 64, (1.0, 1.0), 'X'), (b + 128, 128, (1.0, 1.0), 'Tokyo')]
        d = c.ranges(G(), lambda la, lo: 4, ['区']); v, x, k = [], 0, 0
        for b in __import__('base64').b64decode(d['b64']):
            x |= (b & 127) << k; k += 7
            if b < 128: v.append(x); x = k = 0
        self.assertEqual(v, [int(ipaddress.ip_address('203.0.113.0')), 128, 5, 0, 0, 128, 0, 1]); self.assertEqual(d['operators'], [[64496, 'A'], [64497, 'B']])

    def test_sample_uses_documentation_addresses_only(self):
        d = c.sample(); self.assertTrue(d['sample']); self.assertTrue(all(r['ip'].startswith(('203.0.113.', '198.51.100.', '192.0.2.')) for r in d['ips'])); self.assertEqual(len({r['ip'] for r in d['ips']}), d['tokyo']); self.assertTrue(all('見本' in o[1] for o in d['operators']))

    def test_real_ward_lookup(self):
        find, names = c.ward_of()
        for lat, lon, n in ((35.6938, 139.7530, '千代田区'), (35.6895, 139.6917, '新宿区'), (35.6586, 139.7454, '港区'), (35.6580, 139.7016, '渋谷区'), (35.7101, 139.8107, '墨田区'), (35.5494, 139.7798, '大田区')): self.assertEqual(names[find(lat, lon)], n)
        self.assertEqual(find(34.69, 135.5), -1)


if __name__ == '__main__': unittest.main()
